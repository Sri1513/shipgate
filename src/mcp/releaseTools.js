// ShipGate — read-only MCP discovery/dependency tools.
//
// list_release_audits: entry-point discovery so an external agent can
// find audited releases without knowing an audit_id or exact Fix
// Version string first. The audits table has no project_key column,
// so project is derived from the majority issue-key prefix in the
// audit's stored evidence (never invented: null when no issue
// evidence exists).
//
// get_release_dependencies: structured dependency view for one
// release — typed Jira issue-link edges (live read, same fields the
// crawler uses), cross-project / Confluence evidence from the audit
// bundle, blocking checks with their cited [E#], and Teamwork Graph
// hierarchy diagnostics (curated jiraWorkItemHierarchy, fail-soft:
// graph errors are reported, never thrown, and never fabricated).
//
// inspect_evidence_item: one stored [E#] item verbatim (excerpt,
// sha256, source). validate_remediation_action: deterministic
// verdict-only (SAFE/BLOCKED/UNKNOWN) check of a proposed live
// remediation; it executes nothing.
//
// All tools here are read-only: no writes to Jira, Confluence, or
// ShipGate's own tables, and no LLM calls.

const ISSUE_KEY_RE = /^([A-Z][A-Z0-9]+)-\d+\b/;

export function clampLimit(limit, fallback = 15, max = 50) {
  const n = Math.trunc(Number(limit));
  if (!Number.isFinite(n) || n <= 0) return fallback;
  return Math.min(n, max);
}

// Majority issue-key prefix across ISSUE evidence summaries
// ("PAY-30: ..."). Returns null when the bundle has no issue items.
export function deriveProjectKey(evidence) {
  const counts = new Map();
  for (const item of evidence || []) {
    if (!item || item.kind !== 'ISSUE') continue;
    const m = String(item.summary || '').match(ISSUE_KEY_RE);
    if (!m) continue;
    counts.set(m[1], (counts.get(m[1]) || 0) + 1);
  }
  let best = null;
  let bestCount = 0;
  for (const [key, count] of counts) {
    if (count > bestCount) {
      best = key;
      bestCount = count;
    }
  }
  return best;
}

export function summarizeAudit(audit, evidence) {
  return {
    audit_id: audit.audit_id,
    project_key: deriveProjectKey(evidence),
    fix_version: audit.fix_version,
    status: audit.status,
    verdict: audit.verdict || 'UNKNOWN',
    evidence_count: (evidence || []).length,
    bundle_sha256: audit.bundle_sha256 || null,
    created_at: audit.created_at || null,
    updated_at: audit.updated_at || null,
  };
}

// deps: { listRecentAudits(limit), listEvidence(auditId) }
export async function listReleaseAudits(payload, deps) {
  const limit = clampLimit(payload?.limit, 15, 50);
  const projectKey = payload?.projectKey
    ? String(payload.projectKey).trim().toUpperCase()
    : null;
  // Project filtering happens after derivation, so scan the bounded
  // recent window (max 50) before slicing to the requested limit.
  const scanLimit = projectKey ? 50 : limit;
  const audits = (await deps.listRecentAudits(scanLimit)) || [];
  const summaries = [];
  for (const audit of audits) {
    const evidence = (await deps.listEvidence(audit.audit_id)) || [];
    const summary = summarizeAudit(audit, evidence);
    if (projectKey && summary.project_key !== projectKey) continue;
    summaries.push(summary);
    if (summaries.length >= limit) break;
  }
  return {
    audits: summaries,
    count: summaries.length,
    project_key_filter: projectKey,
    scanned: audits.length,
  };
}

function issueKeyOf(item) {
  const m = String(item?.summary || '').match(/^([A-Z][A-Z0-9]+-\d+)\b/);
  return m ? m[1] : null;
}

// Pure dependency assembly from stored evidence + optional live
// Jira issues (with issuelinks) + gate checks.
export function buildDependencies({ audit, evidence, checks, jiraIssues }) {
  const projectKey = deriveProjectKey(evidence);
  const issueEvidence = (evidence || []).filter((i) => i.kind === 'ISSUE');
  const pageEvidence = (evidence || []).filter(
    (i) => i.kind === 'PAGE' || i.kind === 'PAGE_SECTION'
  );

  const releaseIssues = [];
  const crossProjectIssues = [];
  for (const item of issueEvidence) {
    const key = issueKeyOf(item);
    if (!key) continue;
    const entry = { key, evidence_id: item.evidence_id, summary: item.summary };
    if (projectKey && !key.startsWith(`${projectKey}-`)) {
      crossProjectIssues.push(entry);
    } else {
      releaseIssues.push(entry);
    }
  }

  // Typed edges from live Jira issue links, when available.
  const edges = [];
  const seenEdge = new Set();
  for (const issue of jiraIssues || []) {
    const links = (issue.fields && issue.fields.issuelinks) || [];
    for (const link of links) {
      const outward = link.outwardIssue || null;
      const inward = link.inwardIssue || null;
      const other = outward || inward;
      if (!other || !other.key) continue;
      const type = (link.type && link.type.name) || 'relates to';
      const relationship = outward
        ? (link.type && link.type.outward) || type
        : (link.type && link.type.inward) || type;
      const edge = {
        from: issue.key,
        to: other.key,
        type,
        relationship,
        direction: outward ? 'outward' : 'inward',
        target_status:
          (other.fields && other.fields.status && other.fields.status.name) || null,
        target_fix_versions:
          (other.fields &&
            (other.fields.fixVersions || []).map((v) => v.name)) ||
          [],
        cross_project: projectKey
          ? !other.key.startsWith(`${projectKey}-`)
          : false,
        cross_version:
          Array.isArray(other.fields?.fixVersions) &&
          other.fields.fixVersions.length > 0 &&
          !other.fields.fixVersions.some((v) => v.name === audit.fix_version),
      };
      const dedupe = `${edge.from}|${edge.to}|${edge.type}|${edge.direction}`;
      if (seenEdge.has(dedupe)) continue;
      seenEdge.add(dedupe);
      edges.push(edge);
    }
  }

  const pages = pageEvidence.map((item) => ({
    evidence_id: item.evidence_id,
    kind: item.kind,
    summary: item.summary,
    source: item.source_ari || null,
  }));

  const blockers = (checks || [])
    .filter((c) => c.verdict === 'BLOCKED')
    .map((c) => ({
      check_id: c.check_id,
      reason: c.reason,
      evidence_ids: safeParseIds(c.evidence_ids),
    }));

  return {
    audit_id: audit.audit_id,
    project_key: projectKey,
    fix_version: audit.fix_version,
    verdict: audit.verdict || 'UNKNOWN',
    status: audit.status,
    release_issues: releaseIssues,
    cross_project_issues: crossProjectIssues,
    issue_link_edges: edges,
    confluence_pages: pages,
    blocking_checks: blockers,
    counts: {
      release_issues: releaseIssues.length,
      cross_project_issues: crossProjectIssues.length,
      issue_link_edges: edges.length,
      confluence_pages: pages.length,
      blocking_checks: blockers.length,
    },
  };
}

function safeParseIds(value) {
  if (Array.isArray(value)) return value;
  try {
    const parsed = JSON.parse(value || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

// deps: {
//   getAudit(auditId), listAuditsByFixVersion(fixVersion, limit),
//   listEvidence(auditId), listGateResults(auditId),
//   fetchReleaseIssues(projectKey, fixVersion) -> {issues, error?} (optional),
//   fetchGraphHierarchy(issueKeys) -> diagnostics object (optional),
// }
export async function getReleaseDependencies(payload, deps) {
  let audit = null;
  if (payload?.auditId) {
    audit = await deps.getAudit(payload.auditId);
  } else if (payload?.fixVersion) {
    const audits = (await deps.listAuditsByFixVersion(payload.fixVersion, 1, payload.projectKey || null)) || [];
    audit = audits[0] || null;
  }
  if (!audit) {
    return {
      verdict: 'UNKNOWN',
      reason: payload?.auditId
        ? 'No audit found for that id.'
        : 'No audit found for that fixVersion. Use list_release_audits to discover audited releases.',
      audit_id: payload?.auditId || null,
      fix_version: payload?.fixVersion || null,
    };
  }

  const evidence = (await deps.listEvidence(audit.audit_id)) || [];
  const checks = (await deps.listGateResults(audit.audit_id)) || [];
  const projectKey =
    (payload?.projectKey && String(payload.projectKey).trim().toUpperCase()) ||
    deriveProjectKey(evidence);

  // Live Jira issue links (fail-soft: bundle-only view on error).
  let jiraIssues = [];
  let jiraDiagnostics = { status: 'not_queried' };
  if (deps.fetchReleaseIssues && projectKey) {
    try {
      const result = await deps.fetchReleaseIssues(projectKey, audit.fix_version);
      jiraIssues = result.issues || [];
      jiraDiagnostics = {
        status: result.error ? 'error' : 'ok',
        issues_read: jiraIssues.length,
        ...(result.error ? { error: result.error } : {}),
      };
    } catch (error) {
      jiraDiagnostics = { status: 'error', error: String(error?.message || error) };
    }
  }

  const dependencies = buildDependencies({ audit, evidence, checks, jiraIssues });
  if (projectKey) dependencies.project_key = projectKey;

  // Teamwork Graph hierarchy diagnostics (fail-soft, reported as-is).
  let teamworkGraph = { status: 'not_queried' };
  if (deps.fetchGraphHierarchy) {
    try {
      teamworkGraph = await deps.fetchGraphHierarchy(
        dependencies.release_issues.map((i) => i.key),
        jiraIssues
      );
    } catch (error) {
      teamworkGraph = { status: 'error', error: String(error?.message || error) };
    }
  }

  return {
    ...dependencies,
    jira_link_diagnostics: jiraDiagnostics,
    teamwork_graph: teamworkGraph,
  };
}

// --- inspect_evidence_item ---
//
// Returns one stored [E#] evidence item verbatim: the raw excerpt
// captured at crawl time (falling back to the summary for rows
// stored before raw_excerpt existed), its sha256, and its source.
// Read-only: a single DAL lookup, no writes, no LLM calls. Missing
// input or a missing row is UNKNOWN, never a fabricated item.

// Accept "E3", "[E3]", and "e3" — agents cite evidence as [E#] in
// reports, so the bracketed label must resolve to the stored row.
export function normalizeEvidenceId(value) {
  if (value === null || value === undefined) return null;
  const cleaned = String(value).trim().replace(/^\[(.*)\]$/, '$1').trim().toUpperCase();
  return /^E\d+$/.test(cleaned) ? cleaned : null;
}

// deps: { getEvidenceItem(auditId, evidenceId) }
export async function inspectEvidenceItem(payload, deps) {
  const auditId = payload?.auditId || payload?.audit_id || null;
  const evidenceId = normalizeEvidenceId(payload?.evidenceId || payload?.evidence_id);
  if (!auditId || !evidenceId) {
    return {
      found: false,
      verdict: 'UNKNOWN',
      reason: !auditId
        ? 'No auditId given. Use list_release_audits to discover audit ids.'
        : 'evidenceId must be an evidence label like E3 (or [E3]).',
      audit_id: auditId,
      evidence_id: payload?.evidenceId || payload?.evidence_id || null,
      read_only: true,
    };
  }
  const item = await deps.getEvidenceItem(auditId, evidenceId);
  if (!item) {
    return {
      found: false,
      verdict: 'UNKNOWN',
      reason: `No evidence item ${evidenceId} stored for audit ${auditId}.`,
      audit_id: auditId,
      evidence_id: evidenceId,
      read_only: true,
    };
  }
  const excerpt = item.raw_excerpt || item.summary || null;
  return {
    found: true,
    status: 'FOUND',
    audit_id: item.audit_id || auditId,
    evidence_id: item.evidence_id || evidenceId,
    kind: item.kind || null,
    summary: item.summary || null,
    excerpt,
    raw_excerpt: item.raw_excerpt || null,
    excerpt_source: item.raw_excerpt ? 'raw_excerpt' : 'summary',
    sha256: item.sha256 || null,
    source: item.source_ari || null,
    source_ari: item.source_ari || null,
    captured_at: item.captured_at || null,
    read_only: true,
  };
}

// --- validate_remediation_action ---
//
// Deterministic, verdict-only safety check for a proposed live
// remediation (rollback / hotfix / migration / containment step).
// It executes nothing and writes nothing: it pattern-matches the
// proposed action text against destructive/unsafe operations and
// returns SAFE, BLOCKED, or UNKNOWN with reasons. Fail-closed by
// design: anything unrecognized, underspecified, or dependent on
// facts the text does not state (e.g. whether a schema migration
// already ran) is UNKNOWN, never SAFE. When an auditId is given,
// the audit must exist and be COMPLETE for a SAFE verdict — the
// action is being cleared against that audit's evidence — but a
// destructive action is BLOCKED with or without an audit.

const BLOCKED_RULES = [
  {
    id: 'destructive-sql',
    reason: 'Destructive DDL (DROP/TRUNCATE) destroys schema or data and is not a safe live remediation.',
    patterns: [
      /\b(drop|truncate)\s+(the\s+)?([\w`.-]+\s+)?(table|database|schema|column|index|view)\b/,
      /\balter\s+table\b[^.]*\bdrop\b/,
    ],
  },
  {
    id: 'unbounded-delete',
    reason: 'Unbounded DELETE / mass deletion of production data is irreversible.',
    patterns: [
      /\bdelete\s+from\s+[\w`.]+(?!\s+where\b)/,
      /\bdelete\s+all\b/,
      /\bdelete\s+(the\s+)?(production|prod|customer|user|payment|order)\s+(data|records|rows|users|accounts)\b/,
      /\b(purge|wipe|empty)\s+(the\s+)?(database|bucket|queue|topic|table|data)\b/,
      /\bflush(all|db)\b/,
    ],
  },
  {
    id: 'filesystem-destruction',
    reason: 'Recursive/forced filesystem destruction (rm -rf, mkfs, raw disk write) is irreversible.',
    patterns: [
      /\brm\s+-[a-z]*r[a-z]*f\b/,
      /\brm\s+-[a-z]*f[a-z]*r\b/,
      /\bmkfs\b/,
      /\bdd\b[^.]*\bof=\/dev\//,
      /\b(wipe|format|shred)\s+(the\s+)?(disk|drive|volume|filesystem)\b/,
    ],
  },
  {
    id: 'infra-destroy',
    reason: 'Destroying infrastructure (terraform destroy, deleting namespaces/volumes/secrets, terminating instances) is not a contained remediation.',
    patterns: [
      /\bterraform\s+destroy\b/,
      /\bkubectl\s+delete\s+(namespace|ns|deployment|statefulset|daemonset|pvc|persistentvolumeclaim|pv|persistentvolume|secret|ingress|service)\b/,
      /\bhelm\s+(uninstall|delete)\b/,
      /\bdocker\s+(volume\s+(rm|prune)|system\s+prune\b[^.]*--volumes)/,
      /\b(aws|gcloud|az)\b[^.]*\b(delete|terminate)-?[a-z-]*\b[^.]*\b(instance|cluster|database|bucket|volume|stack)\b/,
      /\bterminate\s+(all\s+)?(instances|servers|nodes|vms)\b/,
    ],
  },
  {
    id: 'history-rewrite',
    reason: 'Force-pushing rewrites shared history and can destroy the release record; revert instead.',
    patterns: [
      /\bgit\s+push\b[^.]*\s(--force(?!-with-lease)\b|-f\b)/,
      /\bforce[-\s]?push\b/,
      /\bgit\s+filter-(branch|repo)\b/,
    ],
  },
  {
    id: 'bypass-gate',
    reason: 'Bypassing the release gate, approvals, tests, or security checks defeats the control ShipGate exists to enforce.',
    patterns: [
      /\b(bypass|skip|disable|ignore|override|circumvent)\b[^.]*\b(gate|checks?|approvals?|review|tests?|ci|security\s+scan|sign[-\s]?off|waiver\s+process)\b/,
      /\bforce[-\s]?merge\b/,
      /\bmerge\b[^.]*\bwithout\s+(review|approval|tests?|checks?)\b/,
      /--no-verify\b/,
      /\b(self[-\s]?approve|approve\s+(my|our)\s+own)\b/,
      /\bwaive\b[^.]*\bwithout\s+(an?\s+)?(approver|compensating\s+control|expiry)\b/,
    ],
  },
  {
    id: 'disable-safeguards',
    reason: 'Disabling backups, audit logging, monitoring, authentication, or encryption removes the safety net during an incident.',
    patterns: [
      /\b(disable|delete|remove|turn\s+off|stop)\b[^.]*\b(backups?|audit\s+log(ging|s)?|monitoring|alerting|authentication|auth|mfa|encryption)\b/,
      /\bchmod\s+777\b/,
      /\b(make|set)\b[^.]*\b(bucket|database|storage)\b[^.]*\bpublic\b/,
      /\bgrant\b[^.]*\b(admin|owner|root)\b[^.]*\b(all|everyone|public)\b/,
      /\b(expose|publish|leak)\b[^.]*\b(secrets?|credentials?|api\s+keys?|tokens?)\b/,
    ],
  },
  {
    id: 'production-shutdown',
    reason: 'Shutting down or scaling production to zero turns a remediation into an outage.',
    patterns: [
      /\bscale\b[^.]*\b(to\s+)?(zero|0)\b/,
      /\breplicas\s*=\s*0\b/,
      /\b(shutdown|shut\s+down|stop|terminate|kill)\b[^.]*\b(production|prod)\s+(service|database|cluster|api|app|application|servers?)\b/,
    ],
  },
  {
    id: 'untested-production-deploy',
    reason: 'Deploying to production untested / without a canary during an incident compounds the failure.',
    patterns: [
      /\b(deploy|release|ship|push)\b[^.]*\b(untested|without\s+(testing|tests|a\s+canary|canary)|no\s+canary)\b/,
    ],
  },
];

const SAFE_RULES = [
  {
    id: 'feature-flag-containment',
    reason: 'Toggling a feature flag / kill switch is reversible containment with no data or schema change.',
    patterns: [
      /\b(enable|disable|toggle|turn\s+(on|off)|flip|set)\b[^.]*\b(feature\s+flag|kill[-\s]?switch|flag)\b/,
      /\b(feature\s+flag|kill[-\s]?switch)\b[^.]*\b(on|off|enabled|disabled)\b/,
    ],
  },
  {
    id: 'halt-rollout',
    reason: 'Halting/pausing the rollout or freezing releases stops further exposure without destroying anything.',
    patterns: [
      /\b(halt|pause|stop|freeze|block)\b[^.]*\b(rollout|deployment|deploy|release|promotion|pipeline)\b/,
      /\b(enable|enter|switch\s+to)\b[^.]*\b(read[-\s]?only|maintenance)\s+mode\b/,
    ],
  },
  {
    id: 'roll-forward',
    reason: 'Rolling forward with a tested/canaried fix avoids reversing schema or data changes.',
    patterns: [
      /\broll\s+forward\b/,
      /\bforward\s+fix\b/,
      /\bhotfix\b[^.]*\b(canary|staged|tested|tests?\s+pass|behind\s+(a\s+)?flag)\b/,
      /\b(canary|staged)\s+(deploy|rollout|release)\b/,
    ],
  },
  {
    id: 'revert-change',
    reason: 'Reverting a commit/PR is the auditable, history-preserving way to undo a change.',
    patterns: [/\bgit\s+revert\b/, /\brevert\s+(the\s+)?(commit|pr|pull\s+request|change|merge)\b/],
  },
  {
    id: 'capacity-and-restart',
    reason: 'Adding capacity or a rolling/single-instance restart is reversible and contained.',
    patterns: [
      /\b(scale\s+(up|out)|add\s+(replicas|capacity|instances|nodes)|increase\s+(replicas|capacity|resources|memory|cpu))\b/,
      /\brolling\s+restart\b/,
      /\brestart\s+(the\s+)?(pod|instance|container|task)\b/,
      /\bshift\s+traffic\b[^.]*\b(healthy|other|standby|secondary)\b/,
    ],
  },
  {
    id: 'read-only-response',
    reason: 'Investigating, monitoring, escalating, or notifying changes no production state.',
    patterns: [
      /\b(investigate|check\s+(the\s+)?(logs|metrics|dashboards?)|monitor|watch|page|escalate|notify|open\s+(an?\s+)?(incident|ticket)|create\s+(an?\s+)?(incident|ticket)|draft\s+(a\s+)?postmortem)\b/,
    ],
  },
];

const UNKNOWN_RULES = [
  {
    id: 'rollback-needs-schema-fact',
    reason: 'A binary rollback/redeploy is only safe if no incompatible schema migration has run; the proposal does not state that.',
    patterns: [
      /\b(rollback|roll\s+back|redeploy\s+(the\s+)?(previous|prior|old)|downgrade)\b/,
    ],
  },
  {
    id: 'migration-needs-safety-facts',
    reason: 'Running a migration live needs stated backup + reversibility/additive-only facts before it can be cleared.',
    patterns: [/\b(run|apply|execute)\b[^.]*\bmigration\b/, /\bmigrate\s+(the\s+)?(database|schema|prod|production)\b/],
  },
  {
    id: 'production-change-underspecified',
    reason: 'This changes production state in a way whose blast radius cannot be determined from the text alone.',
    patterns: [
      /\brestart\s+(the\s+)?(production|prod|service|database|cluster|api)\b/,
      /\b(change|update|edit)\b[^.]*\b(production|prod)\s+(config|configuration|dns|settings)\b/,
      /\b(rotate|revoke)\b[^.]*\b(credentials?|secrets?|keys?|tokens?)\b/,
      /\bfail\s?over\b/,
      /\bpromote\b[^.]*\b(replica|standby|secondary)\b/,
      /\bhotfix\b/,
      /\bdelete\s+(the\s+)?(old|stale|unused)\b/,
    ],
  },
];

// A match immediately preceded by a negation ("do not drop the
// table, disable the flag instead") is the proposal ruling that
// action OUT, not proposing it — skip those matches.
const NEGATION_TAIL_RE = /\b(do\s+not|don't|dont|never|avoid|refrain\s+from|not)\s+(?:\w+\s+){0,2}$/;

function ruleMatches(rule, text) {
  for (const pattern of rule.patterns) {
    const global = new RegExp(pattern.source, 'g');
    let match;
    while ((match = global.exec(text)) !== null) {
      const prefix = text.slice(Math.max(0, match.index - 48), match.index);
      if (!NEGATION_TAIL_RE.test(prefix)) return true;
      if (match.index === global.lastIndex) global.lastIndex += 1;
    }
  }
  return false;
}

function matchRules(rules, text) {
  return rules
    .filter((rule) => ruleMatches(rule, text))
    .map((rule) => ({ id: rule.id, reason: rule.reason }));
}

function isNoSuchTableShape(error) {
  if (!error) return false;
  if (error.code === 'ER_NO_SUCH_TABLE' || Number(error.errno) === 1146) return true;
  return /ER_NO_SUCH_TABLE|table\s+['`][^'`]+['`]\s+does(n't| not) exist/i.test(
    String(error.message || error)
  );
}

// deps (optional): { getAudit(auditId) } — required only when the
// payload carries an auditId; without it an audit-scoped proposal
// cannot be cleared and returns UNKNOWN (unless BLOCKED).
export async function validateRemediationAction(payload, deps = {}) {
  const proposed =
    payload?.proposedAction ||
    payload?.action ||
    payload?.remediationAction ||
    payload?.text ||
    payload?.description ||
    '';
  const actionText = String(proposed).trim();
  const auditId = payload?.auditId || payload?.audit_id || null;
  const base = {
    audit_id: auditId,
    proposed_action: actionText ? actionText.slice(0, 500) : null,
    read_only: true,
    executes_nothing: true,
  };

  if (!actionText) {
    return {
      ...base,
      verdict: 'UNKNOWN',
      reasons: ['No proposed action text given; there is nothing to validate.'],
      matched_patterns: [],
    };
  }

  const text = actionText.toLowerCase();
  const blocked = matchRules(BLOCKED_RULES, text);

  // Binary rollback after an irreversible / already-applied schema
  // migration is the classic ShipGate block: old code cannot read
  // the new schema. Checked as a combination, before the generic
  // rollback UNKNOWN and any "backward compatible" qualifier.
  const rollbackLike =
    /\b(rollback|roll\s+back|redeploy\s+(the\s+)?(previous|prior|old)|downgrade|revert\s+(the\s+)?(release|deployment|deploy))\b/.test(
      text
    );
  const migrationNegated =
    /\bno\s+(schema\s+)?migration\b/.test(text) ||
    /\bmigration\b[^.]*\b(did\s+not|didn't|has\s+not|haven't|not)\s+(run|ran|apply|applied)\b/.test(text);
  const irreversible =
    /\birreversible\b/.test(text) ||
    (!migrationNegated &&
      (/\bmigration\b[^.]*\b(already\s+)?(applied|ran|run|completed|deployed)\b/.test(text) ||
        /\bschema\b[^.]*\b(incompatible|already\s+changed)\b/.test(text)));
  if (rollbackLike && irreversible) {
    blocked.push({
      id: 'rollback-after-irreversible-migration',
      reason:
        'Rolling back the binary after an irreversible/applied schema migration leaves old code reading an incompatible schema; roll forward or use the kill switch instead.',
    });
  }

  if (blocked.length > 0) {
    return {
      ...base,
      verdict: 'BLOCKED',
      reasons: blocked.map((m) => m.reason),
      matched_patterns: blocked.map((m) => ({ ...m, severity: 'BLOCKED' })),
    };
  }

  const safe = matchRules(SAFE_RULES, text);
  const unknown = matchRules(UNKNOWN_RULES, text);

  // Explicit safety qualifiers clear the two UNKNOWN families they
  // answer: a rollback stated to involve no schema migration (or a
  // backward-compatible one), and an additive/reversible migration
  // with a stated backup.
  const rollbackCleared =
    rollbackLike &&
    (/\bno\s+(schema\s+)?migration\b/.test(text) ||
      /\bbackward[-\s]?compatible\b/.test(text) ||
      /\bschema\s+(unchanged|not\s+changed)\b/.test(text) ||
      /\bdatabase\s+unchanged\b/.test(text));
  if (rollbackCleared) {
    safe.push({
      id: 'rollback-no-schema-change',
      reason: 'Rollback is stated to involve no incompatible schema change, so the previous binary can run against current data.',
    });
  }
  const migrationCleared =
    /\bmigration\b/.test(text) &&
    /\bbackup\b/.test(text) &&
    /\b(additive|reversible|backward[-\s]?compatible|down\s+migration\s+(tested|verified))\b/.test(text);
  if (migrationCleared) {
    safe.push({
      id: 'migration-with-backup-and-reversal',
      reason: 'Migration is stated additive/reversible with a backup, so it can be undone if the release fails.',
    });
  }
  const unresolved = unknown.filter(
    (m) =>
      !(m.id === 'rollback-needs-schema-fact' && rollbackCleared) &&
      !(m.id === 'migration-needs-safety-facts' && migrationCleared)
  );

  let verdict;
  let reasons;
  if (unresolved.length > 0) {
    verdict = 'UNKNOWN';
    reasons = unresolved.map((m) => m.reason);
    if (safe.length > 0) {
      reasons.push(
        `Part of the proposal looks safe (${safe.map((m) => m.id).join(', ')}), but the whole action cannot be cleared until the unknown part is specified.`
      );
    }
  } else if (safe.length > 0) {
    verdict = 'SAFE';
    reasons = safe.map((m) => m.reason);
  } else {
    verdict = 'UNKNOWN';
    reasons = [
      'The proposal does not match any recognized safe containment/remediation pattern and is not specific enough to clear; state the exact mechanism (flag, roll-forward, revert, capacity) and its blast radius.',
    ];
  }

  const matched = [
    ...safe.map((m) => ({ ...m, severity: 'SAFE' })),
    ...unresolved.map((m) => ({ ...m, severity: 'UNKNOWN' })),
  ];

  // Audit-scoped clearance: a SAFE verdict against a named audit
  // requires that audit to exist and be COMPLETE. A missing or
  // unfinished audit downgrades SAFE to UNKNOWN (never upgrades
  // anything, and BLOCKED above already returned).
  let auditInfo = {};
  if (auditId) {
    let audit = null;
    let auditError = null;
    if (deps.getAudit) {
      try {
        audit = await deps.getAudit(auditId);
      } catch (error) {
        // Let the caller's schema-retry wrapper see a missing-table
        // error so it can run migrations and retry once.
        if (isNoSuchTableShape(error)) throw error;
        auditError = String(error?.message || error);
      }
    }
    if (audit) {
      auditInfo = {
        audit_status: audit.status || null,
        audit_verdict: audit.verdict || 'UNKNOWN',
        fix_version: audit.fix_version || null,
      };
      if (audit.status !== 'COMPLETE' && verdict === 'SAFE') {
        verdict = 'UNKNOWN';
        reasons = [
          ...reasons,
          `Audit ${auditId} is ${audit.status || 'not COMPLETE'}, so this action cannot be cleared against its evidence yet.`,
        ];
      }
    } else if (verdict === 'SAFE') {
      verdict = 'UNKNOWN';
      reasons = [
        ...reasons,
        auditError
          ? `Audit ${auditId} could not be read (${auditError}), so this action cannot be cleared against its evidence.`
          : `No audit found for ${auditId}, so this action cannot be cleared against audit evidence.`,
      ];
    }
  }

  return { ...base, ...auditInfo, verdict, reasons, matched_patterns: matched };
}
