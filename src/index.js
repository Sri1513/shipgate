// ShipGate — Forge app (Phase 1 spike + Sprint 1).
// Task 2 stubbed every handler so the spike could verify the PLATFORM
// (deploy, install, Rovo, @forge/llm, Forge SQL, async consumer,
// drift trigger). SHIP-18 made the audit path real: startReleaseAudit
// creates the audit row, the consumer runs the Stage 1 crawler and
// persists the [E#] evidence registry, getAuditReport reads it back.
// checkReleaseGate is real since SHIP-19 (Stage 2 rules): it reads the
// latest COMPLETE audit for the Fix Version plus its gate_results.
// Language: JavaScript — the rovo-agent template scaffolded JS,
// and its own guide says vanilla JS. TypeScript is a later call.
import { Queue } from '@forge/events';
import { chat } from '@forge/llm';
import Resolver from '@forge/resolver';
import { sql } from '@forge/sql';
import api, { route, getAppContext } from '@forge/api';
import { ensureSchema, runMigrations, runWithSchemaRetry } from './storage/migrations.js';
import {
  createAudit,
  getAudit,
  updateAudit,
  addEvidenceItem,
  listEvidence,
  clearEvidence,
  listAuditsByFixVersion,
  listRecentAudits,
  listWaivers,
  listWaiversForFixVersion,
  addGateResult,
  getEvidenceItem,
  listGateResults,
  clearGateResults,
  expireWaivers as expireLapsedWaivers,
} from './storage/dal.js';
import {
  getAuditVisibility,
  saveAuditVisibility,
} from './storage/auditMetadata.js';
import {
  getActivePolicyPack,
  listPolicyPacks,
  setActivePolicyPack,
} from './storage/policyPacks.js';
import { crawlFixVersion } from './crawler/crawlFixVersion.js';
import { runRules } from './rules/ruleEngine.js';
import { runLlmStage } from './llm/llmStage.js';
import {
  applyActiveWaivers,
  applyMechanicalOverride,
  computeCombinedVerdict,
  verifyLlmClaims,
} from './verifier/forensicVerifier.js';
import {
  recordWaiverWithCommitToken,
  runLiveAblationOnAudit,
  seedDemoScenario,
} from './seeder/seedDemoAudit.js';
import { listAgents } from './agents/agentRegistry.js';
import { getAgentConfig, setAgentConfig } from './agents/agentConfig.js';
import {
  getReleaseDependencies as getReleaseDependenciesTool,
  inspectEvidenceItem as inspectEvidenceItemTool,
  listReleaseAudits as listReleaseAuditsTool,
  validateRemediationAction as validateRemediationActionTool,
} from './mcp/releaseTools.js';
import { candidateProjectKey, normalizeFixVersion } from './mcp/versionResolve.js';
import { runInlineAudit } from './mcp/inlineAudit.js';

const AUDIT_QUEUE_KEY = 'audit-orchestrator';

// Infer projectKey when a caller (such as Rovo Chat or an MCP client) passes
// only fixVersion. Prevents "Payments API v2.4.0" from defaulting to SHIP.
function inferProjectKey(fixVersion, explicitProjectKey) {
  const candidate = candidateProjectKey(fixVersion, explicitProjectKey);
  if (candidate) return candidate;
  const fv = String(fixVersion || '').trim();
  if (/^(payments|pay)\b/i.test(fv)) {
    return 'PAY';
  }
  return 'SHIP';
}

// Resolve agent-supplied version names ("MOBL Version 1.0") against the
// project's actual Jira version list; exact match, then suffix match,
// then strip a known project-key prefix. Best-effort: any fetch failure
// still gets the prefix strip, never blocks the audit.
async function resolveFixVersionInput(payload) {
  const requested = payload?.fixVersion || null;
  const projectKey = inferProjectKey(requested, payload?.projectKey);
  let versionNames = [];
  try {
    const res = await api.asApp().requestJira(
      route`/rest/api/3/project/${projectKey}/versions`, {});
    if (res.ok) {
      const data = await res.json();
      if (Array.isArray(data)) versionNames = data.map((v) => v && v.name).filter(Boolean);
    }
  } catch (err) {
    console.log(`resolveFixVersionInput(${projectKey}) version fetch skipped:`, err?.message || err);
  }
  const resolved = normalizeFixVersion(requested, projectKey, versionNames);
  if (resolved.normalized) {
    console.log(`fixVersion normalized: "${requested}" -> "${resolved.fixVersion}" (project ${projectKey})`);
  }
  return { fixVersion: resolved.fixVersion, projectKey, requestedFixVersion: requested };
}

// --- Read-handler schema guard ---
//
// Every MCP/Rovo read handler runs through readWithSchema: the
// schema is created first (ensureSchema, cached per instance), an
// ER_NO_SUCH_TABLE still surfacing after that triggers one forced
// migration + retry, and any remaining failure fails soft to the
// handler's UNKNOWN/empty shape instead of throwing
// MCP_OPERATION_FAILED at an MCP client. UNKNOWN is fail-closed:
// an agent must never read a storage failure as a passing gate.
async function readWithSchema(operation, fallback) {
  try {
    return await runWithSchemaRetry(operation);
  } catch (error) {
    console.error('read handler failed soft:', error?.message || error);
    return fallback(error);
  }
}

function storageReason(error) {
  const detail = String(error?.message || error || 'unknown error').slice(0, 200);
  return `Release evidence storage is unavailable (${detail}); verdict UNKNOWN until it can be read.`;
}

// --- Rovo actions (shared with rovo:mcp) ---

async function checkReleaseGateInner(payload) {
  const { fixVersion, projectKey } = await resolveFixVersionInput(payload);
  if (!fixVersion) {
    return { verdict: 'UNKNOWN', reason: 'No fixVersion given.', fixVersion: null, blockers: [] };
  }
  let audits = await listAuditsByFixVersion(fixVersion, 1);
  let audit = audits && audits[0];
  let inline = false;
  if (!audit && payload?.inlineAudit !== false) {
    // Audit-on-miss: Forge SQL is partitioned per installation, so an
    // MCP-context database starts empty even when Console audits exist
    // on the same site. Run a bounded inline audit (crawl + rules, no
    // LLM) into this partition instead of returning empty UNKNOWN.
    try {
      const ran = await runInlineAudit(
        { fixVersion, projectKey },
        {
          crawlFixVersion,
          runRules,
          createAudit,
          updateAudit,
          clearEvidence,
          addEvidenceItem,
          clearGateResults,
          addGateResult,
          saveAuditVisibility,
        }
      );
      inline = true;
      console.log(`check-release-gate inline audit ${ran.audit_id} verdict ${ran.verdict} evidence ${ran.evidence_count}`);
      audits = await listAuditsByFixVersion(fixVersion, 1);
      audit = audits && audits[0];
    } catch (error) {
      console.error('inline audit failed:', error?.message || error);
      return {
        verdict: 'UNKNOWN',
        reason: `No stored audit in this partition and inline audit failed (${String(error?.message || error).slice(0, 200)}).`,
        fixVersion,
        blockers: [],
        inline_audit_attempted: true,
      };
    }
  }
  if (!audit) {
    return { verdict: 'UNKNOWN', reason: 'No audit found for that fixVersion.', fixVersion, blockers: [] };
  }
  if (audit.status !== 'COMPLETE') {
    return { verdict: 'UNKNOWN', reason: `Latest audit ${audit.audit_id} is ${audit.status}.`, fixVersion, blockers: [] };
  }
  const checks = await listGateResults(audit.audit_id);
  const blockers = checks
    .filter((c) => c.verdict === 'BLOCKED')
    .map((c) => ({
      checkId: c.check_id,
      reason: c.reason,
      evidenceIds: JSON.parse(c.evidence_ids || '[]'),
    }));
  const unknowns = checks.filter((c) => c.verdict === 'UNKNOWN').length;
  const conditionals = checks.filter((c) => c.verdict === 'CONDITIONAL').length;
  return {
    verdict: audit.verdict || 'UNKNOWN',
    reason:
      audit.verdict === 'BLOCKED'
        ? `${blockers.length} blocking check(s).`
        : audit.verdict === 'UNKNOWN'
          ? `${unknowns} check(s) could not be verified.`
          : audit.verdict === 'CONDITIONAL'
            ? `${conditionals} check(s) cleared via active time-boxed waiver(s).`
            : 'All Stage 2 & Stage 4 checks passed.',
    fixVersion,
    audit_id: audit.audit_id,
    blockers,
    ...(inline ? { inline_audit: true, llm_checks_run: false, note: 'Inline crawl+rules audit (MCP partition had no stored audit); Stage 3/4 LLM checks did not run, so READY is never returned inline.' } : {}),
  };
}

export async function checkReleaseGate(payload) {
  return readWithSchema(
    () => checkReleaseGateInner(payload),
    (error) => ({
      verdict: 'UNKNOWN',
      reason: storageReason(error),
      fixVersion: payload?.fixVersion || null,
      blockers: [],
    })
  );
}

export async function startReleaseAudit(payload) {
  await ensureSchema();
  const { fixVersion, projectKey, requestedFixVersion } = await resolveFixVersionInput(payload);
  const auditId = `spike-${Date.now()}`;
  // Row first, so the Console can poll audits.status from t=0.
  await createAudit({ auditId, fixVersion });
  const queue = new Queue({ key: AUDIT_QUEUE_KEY });
  const { jobId } = await queue.push({
    body: { auditId, fixVersion, projectKey },
  });
  console.log(`start-release-audit: queued ${auditId} (project ${projectKey}) as job ${jobId}`);
  return { audit_id: auditId, projectKey, fixVersion, requestedFixVersion, status: 'QUEUED', jobId };
}

async function getAuditReportInner(payload) {
  const auditId = payload?.auditId || null;
  const audit = auditId ? await getAudit(auditId) : null;
  if (!audit) {
    return {
      audit_id: auditId,
      status: 'UNKNOWN',
      verdict: 'UNKNOWN',
      reason: 'No audit found for that id.',
    };
  }
  const items = await listEvidence(auditId);
  // listEvidence orders by evidence_id as text (E10 before E2);
  // sort numerically for display.
  items.sort((a, b) => Number(a.evidence_id.slice(1)) - Number(b.evidence_id.slice(1)));
  const checks = await listGateResults(auditId);
  const auditWaivers = await listWaivers(auditId);
  // For real (non-demo) audits, include carried-forward waivers from earlier
  // real audits of the same Fix Version so the Console shows active waivers
  // that flipped checks to CONDITIONAL on re-audit.
  let waivers = auditWaivers;
  if (!String(auditId).startsWith('demo-') && audit.fix_version) {
    const versionWaivers = await listWaiversForFixVersion(audit.fix_version);
    const byId = new Map();
    for (const w of [...(versionWaivers || []), ...(auditWaivers || [])]) {
      if (w && w.waiver_id) byId.set(w.waiver_id, w);
    }
    waivers = [...byId.values()];
  }
  const visibility = await getAuditVisibility(auditId);
  return {
    audit_id: audit.audit_id,
    fix_version: audit.fix_version,
    status: audit.status,
    verdict: audit.verdict,
    bundle_sha256: audit.bundle_sha256,
    evidence_count: items.length,
    evidence: items,
    checks,
    waivers,
    visibility_notice: visibility.notice,
    skipped_count: visibility.skippedCount,
    skipped_items: visibility.skippedItems,
    truncated: visibility.truncated,
  };
}

export async function getAuditReport(payload) {
  return readWithSchema(
    () => getAuditReportInner(payload),
    (error) => ({
      audit_id: payload?.auditId || null,
      status: 'UNKNOWN',
      verdict: 'UNKNOWN',
      reason: storageReason(error),
      evidence_count: 0,
      evidence: [],
      checks: [],
      waivers: [],
    })
  );
}

// --- Read-only MCP discovery + dependency tools ---
// list_release_audits: discover audited releases without knowing an
// audit_id. get_release_dependencies: typed issue-link edges, bundle
// cross-references, blocking checks, Teamwork Graph hierarchy.
// No writes, no LLM calls, no new scopes (read:jira-work +
// read:graph:issue:jira already declared).

export async function listReleaseAudits(payload) {
  return readWithSchema(
    () => listReleaseAuditsTool(payload, { listRecentAudits, listEvidence }),
    (error) => ({
      verdict: 'UNKNOWN',
      reason: storageReason(error),
      audits: [],
      count: 0,
      project_key_filter: payload?.projectKey
        ? String(payload.projectKey).trim().toUpperCase()
        : null,
      scanned: 0,
    })
  );
}

// inspect_evidence_item: one stored [E#] item verbatim (excerpt,
// sha256, source). Read-only DAL lookup via the tool module.
export async function inspectEvidenceItem(payload) {
  return readWithSchema(
    () => inspectEvidenceItemTool(payload, { getEvidenceItem }),
    (error) => ({
      found: false,
      verdict: 'UNKNOWN',
      reason: storageReason(error),
      audit_id: payload?.auditId || null,
      evidence_id: payload?.evidenceId || null,
      read_only: true,
    })
  );
}

// validate_remediation_action: deterministic verdict-only check of
// a proposed live remediation. Executes nothing, writes nothing;
// the optional auditId is read (never modified) to clear the action
// against that audit's evidence.
export async function validateRemediationAction(payload) {
  return readWithSchema(
    () => validateRemediationActionTool(payload, { getAudit }),
    async (error) => {
      // Storage failure must not soften a destructive proposal to
      // UNKNOWN: re-run the deterministic check without the audit
      // lookup and keep BLOCKED. Anything else stays UNKNOWN —
      // a SAFE that needed audit evidence cannot be granted here.
      const pure = await validateRemediationActionTool(payload, {});
      if (pure.verdict === 'BLOCKED') return pure;
      return {
        verdict: 'UNKNOWN',
        reasons: [storageReason(error)],
        matched_patterns: pure.matched_patterns || [],
        audit_id: payload?.auditId || null,
        read_only: true,
        executes_nothing: true,
      };
    }
  );
}

async function fetchReleaseIssues(projectKey, fixVersion) {
  const jql = `project = ${projectKey} AND fixVersion = "${String(fixVersion).replace(/"/g, '')}" ORDER BY key ASC`;
  const res = await api.asApp().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      jql,
      fields: ['key', 'summary', 'status', 'fixVersions', 'issuelinks'],
      maxResults: 100,
    }),
  });
  if (!res.ok) return { issues: [], error: `Jira search failed: HTTP ${res.status}` };
  const data = await res.json();
  return { issues: data.issues || [] };
}

function cloudIdFromContext() {
  try {
    const ctx = getAppContext();
    const contexts =
      (ctx && ctx.installation && ctx.installation.contexts) || [];
    for (const c of contexts) {
      if (c && c.cloudId) return c.cloudId;
    }
    const ari = ctx && ctx.contextAri ? String(ctx.contextAri) : '';
    const m = ari.match(/ari:cloud:[^:]+:([0-9a-f-]{36}):/i);
    return m ? m[1] : null;
  } catch {
    return null;
  }
}

// Curated Teamwork Graph traversal: jiraWorkItemHierarchy
// (PARENT/CHILD/BLOCKS/BLOCKED_BY/LINKED) per release issue, capped
// at 10 issues. Fail-soft: any error is reported in diagnostics,
// the bundle/Jira dependency view still returns.
async function fetchGraphHierarchy(issueKeys, jiraIssues) {
  const cloudId = cloudIdFromContext();
  if (!cloudId) {
    return { status: 'unavailable', reason: 'No cloudId in app context.' };
  }
  const byKey = new Map((jiraIssues || []).map((i) => [i.key, i]));
  const targets = (issueKeys || []).filter((k) => byKey.get(k)?.id).slice(0, 10);
  if (targets.length === 0) {
    return { status: 'unavailable', reason: 'No release issue ids available.' };
  }
  const query = `query shipgate_jiraDependencies($id: ID!) {
    jiraWorkItemHierarchy(id: $id, kinds: [PARENT, CHILD, BLOCKS, BLOCKED_BY, LINKED], first: 25) {
      edges {
        node {
          ... on JiraWorkItem {
            id
            key
            summary
            status { name }
          }
        }
      }
      pageInfo { hasNextPage endCursor }
    }
  }`;
  const hierarchies = [];
  const errors = [];
  for (const key of targets) {
    const ari = `ari:cloud:jira:${cloudId}:issue/${byKey.get(key).id}`;
    try {
      const res = await api
        .asUser()
        .requestTeamworkGraph(query, { id: ari }, 'shipgate_jiraDependencies');
      const data = await res.json();
      if (data.errors && data.errors.length > 0) {
        errors.push({ key, error: JSON.stringify(data.errors).slice(0, 300) });
        continue;
      }
      const connection =
        (data.data && data.data.jiraWorkItemHierarchy) || {};
      hierarchies.push({
        key,
        ari,
        related: (connection.edges || [])
          .map((e) => e.node)
          .filter(Boolean)
          .map((n) => ({
            id: n.id || null,
            key: n.key || null,
            summary: n.summary || null,
            status: (n.status && n.status.name) || null,
          })),
        has_next_page: !!(connection.pageInfo && connection.pageInfo.hasNextPage),
      });
    } catch (error) {
      errors.push({ key, error: String(error?.message || error) });
    }
  }
  return {
    status: errors.length === targets.length ? 'error' : 'ok',
    query: 'jiraWorkItemHierarchy',
    issues_queried: targets.length,
    hierarchies,
    ...(errors.length > 0 ? { errors } : {}),
  };
}

export async function getReleaseDependencies(payload) {
  return readWithSchema(
    () =>
      getReleaseDependenciesTool(payload, {
        getAudit,
        listAuditsByFixVersion,
        listEvidence,
        listGateResults,
        fetchReleaseIssues,
        fetchGraphHierarchy,
      }),
    (error) => ({
      verdict: 'UNKNOWN',
      reason: storageReason(error),
      audit_id: payload?.auditId || null,
      fix_version: payload?.fixVersion || null,
    })
  );
}

export async function llmSmokeTest() {
  // Spike test 6: Haiku structured reply inside an action, <55s.
  const response = await chat({
    model: 'claude-haiku-5-5',
    messages: [
      { role: 'user', content: 'Reply with exactly this JSON and nothing else: {"ok": true}' },
    ],
  });
  return { model: 'claude-haiku-5-5', response };
}
// --- Teamwork Graph smoke test (test 8) ---
// Curated queries (no registration needed). Two relationships, same user:
// assigned (expected 0 — no SHIP issue has an assignee) and reported
// (expected 25 rows, first page of 38). Raw Cypher at request time is
// refused for new apps; a persisted customQuery (saved Cypher + queryKey)
// is Sprint 3 (SHIP-26). Operation names are required by the API
// (company_operation format). Backend-only: the same query from a Custom UI
// frontend returns null team nodes with a teamsV2 403, while the backend
// resolver returns real nodes (community-verified).
export async function graphSmokeTest(payload) {
  const userId =
    payload?.userId || 'ari:cloud:identity::user/712020:3e7a2199-d63e-40de-9183-966e02af9931';
  const fields = `edges {
      node {
        ... on JiraWorkItem {
          id
          key
          summary
          status {
            name
          }
        }
      }
    }
    pageInfo {
      hasNextPage
      endCursor
    }`;
  const assignedQuery = `query shipgate_assignedWork($userId: ID!) {
    atlassianUserAssignedJiraWorkItems(userId: $userId, first: 25) {
      ${fields}
    }
  }`;
  const reportedQuery = `query shipgate_reportedWork($userId: ID!) {
    atlassianUserReportedJiraWorkItems(userId: $userId, first: 25) {
      ${fields}
    }
  }`;
  const [assignedRes, reportedRes] = await Promise.all([
    api.asUser().requestTeamworkGraph(assignedQuery, { userId }, 'shipgate_assignedWork'),
    api.asUser().requestTeamworkGraph(reportedQuery, { userId }, 'shipgate_reportedWork'),
  ]);
  const assigned = await assignedRes.json();
  const reported = await reportedRes.json();
  console.log('graph-smoke-test assigned', JSON.stringify(assigned).slice(0, 1000));
  console.log('graph-smoke-test reported', JSON.stringify(reported).slice(0, 1000));
  return {
    query: 'atlassianUserAssignedJiraWorkItems + atlassianUserReportedJiraWorkItems',
    userId,
    assigned,
    reported,
  };
}

export async function auditOrchestrator(event) {
  const body = event?.body || {};
  const { auditId, fixVersion, projectKey } = body;
  console.log('audit-orchestrator received', JSON.stringify(body));
  await ensureSchema();
  const existing = auditId ? await getAudit(auditId) : null;
  if (existing && existing.status === 'COMPLETE') {
    // Idempotent: a retried event for a finished audit is a no-op.
    console.log(`audit ${auditId} already COMPLETE — skipping re-crawl`);
    return { ok: true, auditId, skipped: true };
  }
  try {
    if (!existing) await createAudit({ auditId, fixVersion });
    await updateAudit(auditId, { status: 'RUNNING' });
    const result = await crawlFixVersion({ fixVersion, projectKey });
    // Clear first so a retried partial run cannot double-insert.
    await clearEvidence(auditId);
    for (const item of result.items) {
      await addEvidenceItem({ auditId, ...item });
    }
    // Persist Partial Visibility metadata in Forge KVS if any linked items
    // were unreadable or crawl caps were reached.
    await saveAuditVisibility(auditId, {
      truncated: result.truncated,
      skippedItems: result.skippedItems || [],
    });

    // Stage 2 (SHIP-19): deterministic rules run on the in-memory items
    // (which carry the hashed `content` — assignee, priority, fixVersions).
    // Include waivers on this audit plus carried-forward waivers on the same Fix Version.
    const [auditWaivers, versionWaivers] = await Promise.all([
      listWaivers(auditId),
      listWaiversForFixVersion(fixVersion),
    ]);
    const waiversById = new Map();
    for (const w of [...(versionWaivers || []), ...(auditWaivers || [])]) {
      if (w && w.waiver_id) waiversById.set(w.waiver_id, w);
    }
    const waivers = [...waiversById.values()];

    const { results: stage2Results } = runRules(result.items, { fixVersion, waivers });

    // Stage 3 (SHIP-21): @forge/llm semantic checks with bundle_sha256 cache
    // and hard 2-call circuit-breaker.
    const llmResult = await runLlmStage({
      auditId,
      fixVersion,
      bundleSha256: result.bundleSha256,
      items: result.items,
      stage2Results,
      chatFn: chat,
    });

    // Stage 4 (SHIP-22): fail-closed forensic verification (ID check, prompt
    // injection firewall, exact quote substring check, mechanical override).
    const verifiedChecks = llmResult.cached
      ? applyMechanicalOverride(stage2Results, llmResult.rawChecks)
      : verifyLlmClaims(llmResult.rawChecks, result.items, stage2Results).verifiedChecks;

    // Apply ACTIVE, unexpired time-boxed waivers so waived BLOCKED/UNKNOWN
    // checks flip to CONDITIONAL (naming waiver ID, approver, and expiry).
    const allResults = applyActiveWaivers([...stage2Results, ...verifiedChecks], waivers);
    const verdict = computeCombinedVerdict(allResults);

    await clearGateResults(auditId);
    for (const r of allResults) {
      await addGateResult({ auditId, ...r });
    }
    await updateAudit(auditId, { status: 'COMPLETE', bundle_sha256: result.bundleSha256, verdict });
    console.log(
      `audit ${auditId} COMPLETE: ${result.items.length} evidence items, bundle ${result.bundleSha256}, verdict ${verdict}, llmCalls=${llmResult.llmCalls}, cached=${llmResult.cached}, skipped=${(result.skippedItems || []).length}`
    );
    return {
      ok: true,
      auditId,
      items: result.items.length,
      bundleSha256: result.bundleSha256,
      verdict,
      llmCalls: llmResult.llmCalls,
      cached: llmResult.cached,
      truncated: result.truncated,
      skippedCount: (result.skippedItems || []).length,
    };
  } catch (error) {
    console.error(`audit ${auditId} FAILED:`, error);
    await updateAudit(auditId, { status: 'FAILED' });
    throw error;
  }
}

// --- Drift trigger (test 10) ---

export async function driftRecheck(event) {
  console.log('drift-recheck stub — issue updated', JSON.stringify(event));
  return { ok: true };
}

// --- Nightly waiver expiry (scheduled trigger) ---

export async function expireWaivers() {
  const res = await expireLapsedWaivers();
  console.log(`expire-waivers: marked ${res.expired} lapsed waiver(s) EXPIRED`);
  return { ok: true, ...res };
}

// --- Console resolver (jira:projectPage — SHIP-27) ---

// Auto-initialize Forge SQL tables on a brand-new site install so judges
// never hit "Table doesn't exist" errors before clicking Run Migrations.
async function ensureSqlReady() {
  await ensureSchema();
  return true;
}

// Fetch Fix Versions for the currently open Jira project using the signed-in
// user's permissions (`api.asUser()`). Best-effort: returns [] if unavailable.
async function fetchProjectVersions(projectKey) {
  if (!projectKey) return [];
  try {
    const res = await api
      .asUser()
      .requestJira(route`/rest/api/3/project/${projectKey}/versions`, {});
    if (!res.ok) return [];
    const data = await res.json();
    if (!Array.isArray(data)) return [];
    return data
      .filter((v) => v && v.name && !v.archived)
      .map((v) => ({
        id: v.id,
        name: v.name,
        released: !!v.released,
        releaseDate: v.releaseDate || null,
      }))
      .reverse();
  } catch (err) {
    console.log(`fetchProjectVersions(${projectKey}) skipped:`, err?.message || err);
    return [];
  }
}

const resolver = new Resolver();
resolver.define('getText', () => ({
  text: 'ShipGate Release Readiness Console — evidence-grounded Jira + Confluence release gate.',
}));

resolver.define('getConsoleContext', async (req) => {
  const projectKey =
    req?.payload?.projectKey || req?.context?.extension?.project?.key || null;
  const accountId = req?.context?.accountId || null;

  await ensureSqlReady();

  const [versions, recentAudits, policyState, agentConfig] = await Promise.all([
    fetchProjectVersions(projectKey),
    listRecentAudits(15),
    getActivePolicyPack(),
    getAgentConfig(),
  ]);

  return {
    projectKey,
    accountId,
    versions,
    recentAudits,
    policyPacks: listPolicyPacks(),
    activePolicyPack: policyState,
    agents: listAgents(),
    agentConfig,
  };
});

resolver.define('checkGate', async (req) => {
  await ensureSqlReady();
  return checkReleaseGate(req.payload);
});

resolver.define('startAudit', async (req) => {
  await ensureSqlReady();
  return startReleaseAudit(req.payload);
});

resolver.define('getReport', async (req) => {
  await ensureSqlReady();
  return getAuditReport(req.payload);
});

resolver.define('listRecentAudits', async (req) => {
  await ensureSqlReady();
  return listRecentAudits(req?.payload?.limit || 15);
});

resolver.define('seedDemoScenario', async (req) => {
  await ensureSqlReady();
  return seedDemoScenario({ scenario: req?.payload?.scenario || 'blocked' });
});

resolver.define('recordWaiver', async (req) => {
  await ensureSqlReady();
  const payload = req?.payload || {};
  const approverAccountId =
    req?.context?.accountId || payload.approverAccountId || 'human-release-owner';
  return recordWaiverWithCommitToken({
    auditId: payload.auditId,
    checkId: payload.checkId,
    approverAccountId,
    compensatingControl: payload.compensatingControl,
    expiresAt: payload.expiresAt,
    expectedBundleSha256: payload.expectedBundleSha256 || null,
  });
});

resolver.define('runAblation', async (req) => {
  await ensureSqlReady();
  const payload = req?.payload || {};
  return runLiveAblationOnAudit({
    auditId: payload.auditId,
    targetEvidenceIds: payload.targetEvidenceIds || payload.evidenceId,
  });
});

resolver.define('getPolicyPacks', async () => {
  const active = await getActivePolicyPack();
  return { packs: listPolicyPacks(), active };
});

resolver.define('setPolicyPack', async (req) => {
  const packId = req?.payload?.packId;
  return setActivePolicyPack(packId);
});

resolver.define('llmSmokeTest', () => llmSmokeTest());
resolver.define('graphSmokeTest', (req) => graphSmokeTest(req.payload));
resolver.define('runMigrations', () => runMigrations());
resolver.define('getAgents', async () => {
  const config = await getAgentConfig();
  return { agents: listAgents(), config };
});
resolver.define('setAgentConfig', async (req) => setAgentConfig(req.payload || {}));
export const consoleResolver = resolver.getDefinitions();
