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
import api from '@forge/api';
import { runMigrations } from './storage/migrations.js';
import {
  createAudit,
  getAudit,
  updateAudit,
  addEvidenceItem,
  listEvidence,
  clearEvidence,
  listAuditsByFixVersion,
  listWaivers,
  addGateResult,
  listGateResults,
  clearGateResults,
  expireWaivers as expireLapsedWaivers,
} from './storage/dal.js';
import { crawlFixVersion } from './crawler/crawlFixVersion.js';
import { runRules } from './rules/ruleEngine.js';
import { runLlmStage } from './llm/llmStage.js';
import {
  applyMechanicalOverride,
  computeCombinedVerdict,
  verifyLlmClaims,
} from './verifier/forensicVerifier.js';
import { listAgents } from './agents/agentRegistry.js';
import { getAgentConfig, setAgentConfig } from './agents/agentConfig.js';

const AUDIT_QUEUE_KEY = 'audit-orchestrator';

// Infer projectKey when a caller (such as Rovo Chat or an MCP client) passes
// only fixVersion. Prevents "Payments API v2.4.0" from defaulting to SHIP.
function inferProjectKey(fixVersion, explicitProjectKey) {
  if (explicitProjectKey && String(explicitProjectKey).trim()) {
    return String(explicitProjectKey).trim();
  }
  const fv = String(fixVersion || '').trim();
  if (/^(payments|pay)\b/i.test(fv)) {
    return 'PAY';
  }
  return 'SHIP';
}

// --- Rovo actions (shared with rovo:mcp later) ---

export async function checkReleaseGate(payload) {
  const fixVersion = payload?.fixVersion || null;
  if (!fixVersion) {
    return { verdict: 'UNKNOWN', reason: 'No fixVersion given.', fixVersion: null, blockers: [] };
  }
  const audits = await listAuditsByFixVersion(fixVersion, 1);
  const audit = audits && audits[0];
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
  return {
    verdict: audit.verdict || 'UNKNOWN',
    reason:
      audit.verdict === 'BLOCKED'
        ? `${blockers.length} blocking check(s).`
        : audit.verdict === 'UNKNOWN'
          ? `${unknowns} check(s) could not be verified.`
          : 'All Stage 2 & Stage 4 checks passed.',
    fixVersion,
    audit_id: audit.audit_id,
    blockers,
  };
}

export async function startReleaseAudit(payload) {
  const fixVersion = payload?.fixVersion || null;
  const projectKey = inferProjectKey(fixVersion, payload?.projectKey);
  const auditId = `spike-${Date.now()}`;
  // Row first, so the Console can poll audits.status from t=0.
  await createAudit({ auditId, fixVersion });
  const queue = new Queue({ key: AUDIT_QUEUE_KEY });
  const { jobId } = await queue.push({
    body: { auditId, fixVersion, projectKey },
  });
  console.log(`start-release-audit: queued ${auditId} (project ${projectKey}) as job ${jobId}`);
  return { audit_id: auditId, projectKey, status: 'QUEUED', jobId };
}

export async function getAuditReport(payload) {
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
  return {
    audit_id: audit.audit_id,
    fix_version: audit.fix_version,
    status: audit.status,
    verdict: audit.verdict,
    bundle_sha256: audit.bundle_sha256,
    evidence_count: items.length,
    evidence: items,
    checks,
  };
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

    // Stage 2 (SHIP-19): deterministic rules run on the in-memory items
    // (which carry the hashed `content` — assignee, priority, fixVersions).
    const waivers = await listWaivers(auditId);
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

    const allResults = [...stage2Results, ...verifiedChecks];
    const verdict = computeCombinedVerdict(allResults);

    await clearGateResults(auditId);
    for (const r of allResults) {
      await addGateResult({ auditId, ...r });
    }
    await updateAudit(auditId, { status: 'COMPLETE', bundle_sha256: result.bundleSha256, verdict });
    console.log(
      `audit ${auditId} COMPLETE: ${result.items.length} evidence items, bundle ${result.bundleSha256}, verdict ${verdict}, llmCalls=${llmResult.llmCalls}, cached=${llmResult.cached}`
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

// --- Console resolver (jira:projectPage) ---

const resolver = new Resolver();
resolver.define('getText', () => ({
  text: 'ShipGate Console — spike placeholder. The real console lands in Sprint 3 (SHIP-27).',
}));

resolver.define('checkGate', (req) => checkReleaseGate(req.payload));
resolver.define('startAudit', (req) => startReleaseAudit(req.payload));
resolver.define('getReport', (req) => getAuditReport(req.payload));
resolver.define('llmSmokeTest', () => llmSmokeTest());
resolver.define('graphSmokeTest', (req) => graphSmokeTest(req.payload));
resolver.define('runMigrations', () => runMigrations());
resolver.define('getAgents', async () => {
  const config = await getAgentConfig();
  return { agents: listAgents(), config };
});
resolver.define('setAgentConfig', async (req) => setAgentConfig(req.payload || {}));
export const consoleResolver = resolver.getDefinitions();
