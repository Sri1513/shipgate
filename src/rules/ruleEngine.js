// ShipGate — Stage 2 deterministic rule engine (SHIP-19, Sprint 1).
// Pure functions: no Forge imports, no LLM. The consumer runs these on
// the in-memory crawl items (which carry the hashed `content`) right
// after the crawl, then persists one gate_results row per rule.
// Verdicts: READY | BLOCKED | UNKNOWN. (CONDITIONAL arrives in Stage 5,
// when a human-approved waiver covers a BLOCKED check.)
// Fail-closed: any BLOCKED check blocks the release; any check that
// cannot be evaluated is UNKNOWN, never READY.
//
// The six checks (from final-plan.md Stage 2):
//   R1 open-p0-p1       — an unresolved P0/P1 issue in the release.
//   R2 missing-owner    — a non-Done issue with no assignee.
//   R3 stale-qa         — a Done issue whose last commit landed after
//                         its QA sign-off (PAY-418).
//   R4 cross-version    — a non-Done issue scheduled for a different
//                         Fix Version than the one being audited.
//   R5 stub-runbook     — a doc section that still says TBD / TODO.
//   R6 expired-waiver   — an ACTIVE waiver whose expiry has passed.
//
// Conventions the rules depend on (set by the SHIP-20 seeder for the
// demo; real teams use their own equivalents):
// - Priority names: literal P0/P1, or Jira's Highest/High as the same
//   thing. A team that names priorities differently must map them here.
// - QA timestamps are NOT standard Jira fields: the rule parses dated
//   lines from a Done issue's description or its comments, e.g.
//   "QA verified: 2026-11-20" and "Last commit: 2026-11-22".
//   An issue with no such lines is unverifiable (UNKNOWN), not READY.

const DONE_STATUSES = new Set(['done', 'closed', 'resolved', 'complete', 'completed']);

function isDone(status) {
  return !!status && DONE_STATUSES.has(String(status).trim().toLowerCase());
}

// P0 = literal "P0" or Jira Highest; P1 = literal "P1" or Jira High.
function severity(priority) {
  const p = String(priority || '').trim().toLowerCase();
  if (p === 'highest' || /^p0\b/.test(p)) return 'P0';
  if (p === 'high' || /^p1\b/.test(p)) return 'P1';
  return null;
}

const QA_RE = /(?:qa\s*verifi\w*|qa_verified_at)\s*[:\-]\s*(\d{4}-\d{2}-\d{2})/i;
const COMMIT_RE = /(?:last\s*commit|last_commit_at|commit)\s*[:\-]\s*(\d{4}-\d{2}-\d{2})/i;
const STUB_RE = /\bTBD\b/i;
const STUB_RE2 = /to be (decided|confirmed|determined)/i;
const TODO_RE = /\bTODO\b/i;

function parseDate(text, re) {
  const m = String(text || '').match(re);
  return m ? new Date(`${m[1]}T00:00:00Z`) : null;
}

function issueItems(items) {
  return (items || []).filter((it) => it && it.kind === 'ISSUE' && it.content && typeof it.content === 'object');
}

function pageItems(items) {
  return (items || []).filter(
    (it) => it && (it.kind === 'PAGE' || it.kind === 'PAGE_SECTION') && it.content && typeof it.content === 'object'
  );
}

// R-REG-2 fail-closed guard: detect crawled items whose structured `content`
// field was stripped or missing (as happened in the SHIP-20 regression).
// Returning the affected [E#] IDs lets the rules fail closed to UNKNOWN
// instead of silently returning vacuous READY.
function findMissingContentIds(items, kinds) {
  const kindSet = new Set(kinds);
  return (items || [])
    .filter((it) => it && kindSet.has(it.kind) && (!it.content || typeof it.content !== 'object'))
    .map((it) => it.evidenceId || it.evidence_id || 'UNKNOWN');
}

function result(checkId, verdict, reason, evidenceIds, ownerAccountId = null) {
  return { checkId, verdict, reason, evidenceIds, ownerAccountId };
}

// R1: unresolved P0/P1.
function checkOpenP0P1(items) {
  const missingIds = findMissingContentIds(items, ['ISSUE']);
  if (missingIds.length > 0) {
    return result(
      'R1-open-p0-p1',
      'UNKNOWN',
      'Crawled issue item(s) missing structured content field — cannot evaluate rule (fail-closed).',
      missingIds
    );
  }
  const issues = issueItems(items);
  if (issues.length === 0) {
    return result(
      'R1-open-p0-p1',
      'UNKNOWN',
      'No issue items with structured content in bundle — cannot evaluate rule (fail-closed).',
      []
    );
  }
  const open = issues.filter(
    (it) => severity(it.content.priority) && !isDone(it.content.status)
  );
  if (open.length === 0) {
    return result('R1-open-p0-p1', 'READY', 'No unresolved P0/P1 issues.', []);
  }
  const sev = open.map((it) => `${it.content.key} (${severity(it.content.priority)})`).join(', ');
  return result(
    'R1-open-p0-p1',
    'BLOCKED',
    `Unresolved P0/P1 issue(s): ${sev}.`,
    open.map((it) => it.evidenceId),
    (open[0].content.assignee && open[0].content.assignee.accountId) || null
  );
}

// R2: non-Done issue with no assignee.
function checkMissingOwner(items) {
  const missingIds = findMissingContentIds(items, ['ISSUE']);
  if (missingIds.length > 0) {
    return result(
      'R2-missing-owner',
      'UNKNOWN',
      'Crawled issue item(s) missing structured content field — cannot evaluate rule (fail-closed).',
      missingIds
    );
  }
  const issues = issueItems(items);
  if (issues.length === 0) {
    return result(
      'R2-missing-owner',
      'UNKNOWN',
      'No issue items with structured content in bundle — cannot evaluate rule (fail-closed).',
      []
    );
  }
  const unowned = issues.filter(
    (it) => !isDone(it.content.status) && !it.content.assignee
  );
  if (unowned.length === 0) {
    return result('R2-missing-owner', 'READY', 'Every open issue has an owner.', []);
  }
  const keys = unowned.map((it) => it.content.key).join(', ');
  return result(
    'R2-missing-owner',
    'BLOCKED',
    `Open issue(s) with no owner: ${keys}.`,
    unowned.map((it) => it.evidenceId)
  );
}

// R3: Done issue whose last commit landed after its QA sign-off.
// Dates come from the description or the issue's comments; an issue
// with no date pair is unverifiable, which makes the check UNKNOWN.
function checkStaleQa(items) {
  const missingIds = findMissingContentIds(items, ['ISSUE', 'COMMENT']);
  if (missingIds.length > 0) {
    return result(
      'R3-stale-qa',
      'UNKNOWN',
      'Crawled issue/comment item(s) missing structured content field — cannot verify QA timestamps (fail-closed).',
      missingIds
    );
  }
  const issues = issueItems(items);
  if (issues.length === 0) {
    return result(
      'R3-stale-qa',
      'UNKNOWN',
      'No issue items with structured content in bundle — cannot verify QA sign-off (fail-closed).',
      []
    );
  }
  const done = issues.filter((it) => isDone(it.content.status));
  const commentsByKey = {};
  for (const it of (items || []).filter((i) => i && i.kind === 'COMMENT' && i.content)) {
    (commentsByKey[it.content.key] = commentsByKey[it.content.key] || []).push(it.content.body);
  }
  const stale = [];
  const unverifiable = [];
  for (const it of done) {
    const text = [it.content.description || '', ...(commentsByKey[it.content.key] || [])].join('\n');
    const qa = parseDate(text, QA_RE);
    const commit = parseDate(text, COMMIT_RE);
    if (qa && commit && commit > qa) stale.push(it);
    else if (!qa || !commit) unverifiable.push(it);
  }
  if (stale.length > 0) {
    const keys = stale.map((it) => it.content.key).join(', ');
    return result(
      'R3-stale-qa',
      'BLOCKED',
      `Commit landed after QA sign-off: ${keys}.`,
      stale.map((it) => it.evidenceId),
      (stale[0].content.assignee && stale[0].content.assignee.accountId) || null
    );
  }
  if (unverifiable.length > 0) {
    const keys = unverifiable.map((it) => it.content.key).join(', ');
    return result(
      'R3-stale-qa',
      'UNKNOWN',
      `No QA/commit timestamps on Done issue(s): ${keys} — cannot prove QA is current.`,
      unverifiable.map((it) => it.evidenceId)
    );
  }
  if (done.length === 0) {
    return result('R3-stale-qa', 'READY', 'No Done issues to check QA against.', []);
  }
  return result('R3-stale-qa', 'READY', 'QA sign-off is current on every Done issue.', []);
}

// R4: non-Done issue scheduled for a different Fix Version.
function checkCrossVersion(items, fixVersion) {
  const missingIds = findMissingContentIds(items, ['ISSUE']);
  if (missingIds.length > 0) {
    return result(
      'R4-cross-version',
      'UNKNOWN',
      'Crawled issue item(s) missing structured content field — cannot evaluate rule (fail-closed).',
      missingIds
    );
  }
  const issues = issueItems(items);
  if (issues.length === 0) {
    return result(
      'R4-cross-version',
      'UNKNOWN',
      'No issue items with structured content in bundle — cannot evaluate rule (fail-closed).',
      []
    );
  }
  const drifted = issues.filter((it) => {
    if (isDone(it.content.status)) return false;
    const versions = it.content.fixVersions || [];
    return versions.length > 0 && !versions.includes(fixVersion);
  });
  if (drifted.length === 0) {
    return result('R4-cross-version', 'READY', 'No open issue is scheduled for another version.', []);
  }
  const keys = drifted
    .map((it) => `${it.content.key} (${(it.content.fixVersions || []).join(', ')})`)
    .join(', ');
  return result(
    'R4-cross-version',
    'BLOCKED',
    `Open issue(s) scheduled for a different version: ${keys}.`,
    drifted.map((it) => it.evidenceId),
    (drifted[0].content.assignee && drifted[0].content.assignee.accountId) || null
  );
}

// R5: a doc section that still says TBD / TODO.
function checkStubRunbook(items) {
  const missingIds = findMissingContentIds(items, ['PAGE', 'PAGE_SECTION']);
  if (missingIds.length > 0) {
    return result(
      'R5-stub-runbook',
      'UNKNOWN',
      'Crawled page item(s) missing structured content field — cannot verify runbook completeness (fail-closed).',
      missingIds
    );
  }
  const pages = pageItems(items);
  if (pages.length === 0) {
    return result(
      'R5-stub-runbook',
      'UNKNOWN',
      'No page items with structured content in bundle — cannot verify runbook completeness (fail-closed).',
      []
    );
  }
  const stubs = pages.filter((it) => {
    const text = it.content.text || '';
    return STUB_RE.test(text) || STUB_RE2.test(text) || TODO_RE.test(text);
  });
  if (stubs.length === 0) {
    return result('R5-stub-runbook', 'READY', 'No TBD/TODO left in the release docs.', []);
  }
  const where = stubs
    .map((it) => `${it.content.title}${it.content.heading ? ` — ${it.content.heading}` : ''}`)
    .join('; ');
  return result(
    'R5-stub-runbook',
    'BLOCKED',
    `Unfinished doc section(s): ${where}.`,
    stubs.map((it) => it.evidenceId)
  );
}

// R6: an ACTIVE waiver whose expiry has passed. (listActiveWaivers in
// the DAL already excludes expired ones, so the consumer passes ALL
// waivers for the audit via listWaivers; an empty list is READY.)
function checkExpiredWaiver(waivers, now) {
  const expired = (waivers || []).filter(
    (w) => w.status === 'ACTIVE' && w.expires_at && new Date(w.expires_at) < now
  );
  if (expired.length === 0) {
    return result('R6-expired-waiver', 'READY', 'No expired waivers.', []);
  }
  const ids = expired.map((w) => w.waiver_id).join(', ');
  return result(
    'R6-expired-waiver',
    'BLOCKED',
    `Expired waiver(s) still ACTIVE: ${ids}.`,
    []
  );
}

// Partial-visibility guard: a truncated crawl or skipped linked
// issue/page/remotelink means unseen evidence could hide a blocker,
// so the audit must never roll up to READY. CONFLUENCE_DISCOVERY is
// informational (fallback notice), not missing evidence.
export function partialVisibilityCheck({ truncated = false, skippedItems = [] } = {}) {
  const missing = (skippedItems || []).filter(
    (s) => s && ['ISSUE', 'CONFLUENCE_PAGE', 'REMOTELINK', 'CONFLUENCE_SEARCH'].includes(s.kind)
  );
  if (!truncated && missing.length === 0) return null;
  const parts = [];
  if (truncated) parts.push('crawl hit a size cap (150 issues / 25 pages)');
  if (missing.length > 0) {
    parts.push(`${missing.length} linked item(s) unreadable: ${missing.slice(0, 5).map((s) => `${s.kind} ${s.id}`).join(', ')}`);
  }
  return result(
    'R7-partial-visibility',
    'UNKNOWN',
    `Partial visibility — ${parts.join('; ')}. Unseen evidence could hide a blocker, so READY cannot be proven.`,
    []
  );
}

export function overallVerdict(results) {
  if (results.some((r) => r.verdict === 'BLOCKED')) return 'BLOCKED';
  if (results.some((r) => r.verdict === 'UNKNOWN')) return 'UNKNOWN';
  return 'READY';
}

// items: the crawler's returned items (with .content + .evidenceId).
// opts: { fixVersion, waivers, now }.
export function runRules(items, { fixVersion, waivers = [], now = new Date() } = {}) {
  const results = [
    checkOpenP0P1(items),
    checkMissingOwner(items),
    checkStaleQa(items),
    checkCrossVersion(items, fixVersion),
    checkStubRunbook(items),
    checkExpiredWaiver(waivers, now),
  ];
  return { results, verdict: overallVerdict(results) };
}
