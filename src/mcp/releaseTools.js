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
// Both tools are read-only: no writes to Jira, Confluence, or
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
    const audits = (await deps.listAuditsByFixVersion(payload.fixVersion, 1)) || [];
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
