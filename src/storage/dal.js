// ShipGate — data access layer for the 7 Forge SQL tables (SHIP-17).
// One function per operation the later stages need; no raw SQL leaks
// out of this module except through select() for read-only reports.
//
// SECURITY NOTE (read this before touching this file):
// sql.executeRaw takes a single string — there is NO parameter
// binding. Every value goes through esc(): strings are single-quoted
// with backslashes and embedded quotes doubled. Never interpolate a
// raw value into a query string outside esc().
import { sql } from '@forge/sql';

export function esc(value) {
  if (value === null || value === undefined) return 'NULL';
  if (typeof value === 'number') return String(value);
  if (typeof value === 'boolean') return value ? '1' : '0';
  return `'${String(value).replace(/\\/g, '\\\\').replace(/'/g, "''")}'`;
}

function cols(row) {
  return Object.keys(row)
    .map((c) => `\`${c}\``)
    .join(', ');
}

function vals(row) {
  return Object.values(row).map(esc).join(', ');
}

async function insert(table, row) {
  await sql.executeRaw(`INSERT INTO \`${table}\` (${cols(row)}) VALUES (${vals(row)})`);
  return row;
}

async function update(table, sets, where) {
  const setSql = Object.entries(sets)
    .map(([k, v]) => `\`${k}\` = ${esc(v)}`)
    .join(', ');
  await sql.executeRaw(`UPDATE \`${table}\` SET ${setSql} WHERE ${where}`);
}

export async function select(query) {
  const res = await sql.executeRaw(query);
  return res.rows || [];
}

// --- audits ---
// status: QUEUED | RUNNING | COMPLETE | FAILED. The Console polls
// audits.status (2s, Phase 1-2) until the consumer finishes.
export async function createAudit({ auditId, fixVersion, bundleSha256 = null, projectKey = null }) {
  return insert('audits', {
    audit_id: auditId,
    fix_version: fixVersion,
    project_key: projectKey ? String(projectKey).trim().toUpperCase() : null,
    status: 'QUEUED',
    bundle_sha256: bundleSha256,
  });
}

export async function getAudit(auditId) {
  const rows = await select(
    `SELECT * FROM \`audits\` WHERE \`audit_id\` = ${esc(auditId)}`
  );
  return rows[0] || null;
}

export async function updateAudit(auditId, patch) {
  const allowed = ['status', 'verdict', 'bundle_sha256'];
  const sets = {};
  for (const k of allowed) if (patch[k] !== undefined) sets[k] = patch[k];
  if (Object.keys(sets).length === 0) return;
  await update('audits', sets, `\`audit_id\` = ${esc(auditId)}`);
}

export async function listAuditsByFixVersion(fixVersion, limit = 10, projectKey = null) {
  // Same Fix Version name in two projects must never share a verdict.
  // Legacy rows (project_key NULL, pre-v3) are excluded when a project
  // is known: an inline re-audit is safer than a wrong-project READY.
  const projectClause = projectKey
    ? `AND \`project_key\` = ${esc(String(projectKey).trim().toUpperCase())} `
    : '';
  const safeLimit = Math.max(1, Math.min(Math.trunc(Number(limit) || 10), 50));
  return select(
    `SELECT * FROM \`audits\` WHERE \`fix_version\` = ${esc(fixVersion)} ${projectClause}` +
      `ORDER BY \`created_at\` DESC LIMIT ${safeLimit}`
  );
}

// Recent audits across all Fix Versions for the Console Audit History table.
// Clamps limit defensively to [1, 50] to keep Forge SQL queries fast and bounded.
export async function listRecentAudits(limit = 15) {
  const safeLimit = Math.max(1, Math.min(Math.trunc(Number(limit) || 15), 50));
  return select(
    `SELECT * FROM \`audits\` ORDER BY \`created_at\` DESC LIMIT ${safeLimit}`
  );
}

// Cache-first check (Stage 3 circuit-breaker): a repeat audit of the
// same evidence bundle returns the stored COMPLETE audit at $0 LLM cost.
// When called inside an in-flight audit, pass excludeAuditId so the
// current RUNNING row never matches itself.
export async function getLatestAuditByBundle(bundleSha256, excludeAuditId = null) {
  if (!bundleSha256) return null;
  const excludeClause = excludeAuditId ? `AND \`audit_id\` != ${esc(excludeAuditId)} ` : '';
  const rows = await select(
    `SELECT * FROM \`audits\` WHERE \`bundle_sha256\` = ${esc(bundleSha256)} ` +
      `AND \`status\` = 'COMPLETE' ${excludeClause}` +
      `ORDER BY \`created_at\` DESC LIMIT 1`
  );
  return rows[0] || null;
}

// --- evidence_items ---
// kind: ISSUE | PAGE | PR | TEST | RUNBOOK. evidence_id is the [E#]
// label (E1, E2, ...); sha256 is the content hash of the captured item.
export async function addEvidenceItem({ auditId, evidenceId, kind, sourceAri = null, summary = null, rawExcerpt = null, sha256 }) {
  return insert('evidence_items', {
    audit_id: auditId,
    evidence_id: evidenceId,
    kind,
    source_ari: sourceAri,
    summary,
    raw_excerpt: rawExcerpt,
    sha256,
  });
}

export async function listEvidence(auditId) {
  return select(
    `SELECT * FROM \`evidence_items\` WHERE \`audit_id\` = ${esc(auditId)} ` +
      `ORDER BY \`evidence_id\``
  );
}

export async function getEvidenceItem(auditId, evidenceId) {
  const rows = await select(
    `SELECT * FROM \`evidence_items\` WHERE \`audit_id\` = ${esc(auditId)} ` +
      `AND \`evidence_id\` = ${esc(evidenceId)}`
  );
  return rows[0] || null;
}

// Deletes an audit's evidence rows so a retried consumer run can
// re-crawl without double-inserting on the (audit_id, evidence_id)
// primary key. Called after the COMPLETE guard, before inserting.
export async function clearEvidence(auditId) {
  await sql.executeRaw(
    `DELETE FROM \`evidence_items\` WHERE \`audit_id\` = ${esc(auditId)}`
  );
}

// --- gate_results ---
// One row per deterministic/LLM check. verdict: READY | BLOCKED |
// CONDITIONAL | UNKNOWN. evidence_ids is a JSON array of [E#] labels.
// reason is stored in VARCHAR(1024); truncate safely to <= 1000 chars so
// long LLM explanations plus forensic verification tags never fail INSERT.
export async function addGateResult({ auditId, checkId, verdict, reason = null, ownerAccountId = null, evidenceIds = [] }) {
  const safeReason =
    reason === null || reason === undefined
      ? null
      : String(reason).length > 1000
        ? `${String(reason).slice(0, 999)}…`
        : String(reason);
  return insert('gate_results', {
    audit_id: auditId,
    check_id: checkId,
    verdict,
    reason: safeReason,
    owner_account_id: ownerAccountId,
    evidence_ids: JSON.stringify(evidenceIds),
  });
}

export async function listGateResults(auditId) {
  return select(
    `SELECT * FROM \`gate_results\` WHERE \`audit_id\` = ${esc(auditId)} ` +
      `ORDER BY \`check_id\``
  );
}

// Deletes an audit's gate rows so a retried consumer run can re-run
// the rules without double-inserting on the (audit_id, check_id)
// primary key. Mirrors clearEvidence.
export async function clearGateResults(auditId) {
  await sql.executeRaw(
    `DELETE FROM \`gate_results\` WHERE \`audit_id\` = ${esc(auditId)}`
  );
}

// Update a single gate_results row (e.g. when a human-signed waiver immediately
// flips a BLOCKED/UNKNOWN check to CONDITIONAL on the audited release).
export async function updateGateResult(auditId, checkId, patch = {}) {
  const sets = {};
  if (patch.verdict !== undefined) sets.verdict = patch.verdict;
  if (patch.reason !== undefined) {
    const r = String(patch.reason);
    sets.reason = r.length > 1000 ? `${r.slice(0, 999)}…` : r;
  }
  if (Object.keys(sets).length === 0) return;
  await update(
    'gate_results',
    sets,
    `\`audit_id\` = ${esc(auditId)} AND \`check_id\` = ${esc(checkId)}`
  );
}

// --- waivers ---
// A CONDITIONAL verdict names an approver + compensating control +
// future expiry. The nightly job (expireWaivers) flips lapsed rows
// ACTIVE -> EXPIRED; an expired waiver no longer clears its check.
export async function createWaiver({ waiverId, auditId, checkId, approverAccountId, compensatingControl = null, expiresAt }) {
  return insert('waivers', {
    waiver_id: waiverId,
    audit_id: auditId,
    check_id: checkId,
    approver_account_id: approverAccountId,
    compensating_control: compensatingControl,
    expires_at: expiresAt,
    status: 'ACTIVE',
  });
}

export async function listActiveWaivers(auditId) {
  return select(
    `SELECT * FROM \`waivers\` WHERE \`audit_id\` = ${esc(auditId)} ` +
      `AND \`status\` = 'ACTIVE' AND \`expires_at\` > NOW() ORDER BY \`created_at\``
  );
}

// All waivers for an audit, any status/expiry. Stage 2's R6 needs the
// expired-but-still-ACTIVE ones too — listActiveWaivers filters those
// out, so the rule engine reads through this one instead.
export async function listWaivers(auditId) {
  return select(
    `SELECT * FROM \`waivers\` WHERE \`audit_id\` = ${esc(auditId)} ` +
      `ORDER BY \`created_at\``
  );
}

// All waivers recorded against real (non-demo) audits of the same Fix Version
// so subsequent re-audits carry forward active waivers (and detect expired
// ones in R6) without Judge Sandbox (`demo-*`) waivers ever leaking into live
// production release audits.
export async function listWaiversForFixVersion(fixVersion, { includeDemo = false, projectKey = null } = {}) {
  if (!fixVersion) return [];
  const demoFilter = includeDemo ? '' : " AND a.`audit_id` NOT LIKE 'demo-%'";
  const projectFilter = projectKey
    ? ` AND a.\`project_key\` = ${esc(String(projectKey).trim().toUpperCase())}`
    : '';
  return select(
    `SELECT w.* FROM \`waivers\` w ` +
      `INNER JOIN \`audits\` a ON w.\`audit_id\` = a.\`audit_id\` ` +
      `WHERE a.\`fix_version\` = ${esc(fixVersion)}${demoFilter}${projectFilter} ` +
      `ORDER BY w.\`created_at\``
  );
}

export async function expireWaivers() {
  const lapsed = await select(
    `SELECT \`waiver_id\` FROM \`waivers\` WHERE \`status\` = 'ACTIVE' ` +
      `AND \`expires_at\` <= NOW()`
  );
  for (const { waiver_id } of lapsed) {
    await update('waivers', { status: 'EXPIRED' }, `\`waiver_id\` = ${esc(waiver_id)}`);
  }
  return { expired: lapsed.length };
}

// --- commit_tokens ---
// Single-use, bound to one bundle_sha256, minted by a human click.
// action: PUBLISH_REPORT | POST_BLOCKERS | LOG_WAIVER.
export async function createCommitToken({ token, auditId, bundleSha256, action, expiresAt, createdBy = null }) {
  return insert('commit_tokens', {
    token,
    audit_id: auditId,
    bundle_sha256: bundleSha256,
    action,
    expires_at: expiresAt,
    created_by: createdBy,
  });
}

// Verifies single-use + bundle match + not expired, then burns the
// token. Returns { ok, reason } — never throws for a bad token.
export async function consumeCommitToken(token, bundleSha256) {
  const rows = await select(
    `SELECT * FROM \`commit_tokens\` WHERE \`token\` = ${esc(token)}`
  );
  const row = rows[0];
  if (!row) return { ok: false, reason: 'unknown token' };
  if (row.used_at) return { ok: false, reason: 'token already used' };
  if (row.bundle_sha256 !== bundleSha256) return { ok: false, reason: 'bundle mismatch' };
  const expired = await select(`SELECT NOW() > ${esc(row.expires_at)} AS expired`);
  if (expired[0] && expired[0].expired) return { ok: false, reason: 'token expired' };
  await update('commit_tokens', { used_at: new Date().toISOString().slice(0, 19).replace('T', ' ') }, `\`token\` = ${esc(token)}`);
  return { ok: true, auditId: row.audit_id, action: row.action };
}

// --- deploy_soak_events (Loop 2) ---
// state: SOAKING | SPIKE_DETECTED | ROLLBACK_BLOCKED | MITIGATING |
// VERIFIED_HEALTHY. telemetry is a plain object, stored as JSON text.
export async function recordSoakEvent({ soakId, auditId, fixVersion, state, reversibilityVerdict = null, telemetry = null }) {
  return insert('deploy_soak_events', {
    soak_id: soakId,
    audit_id: auditId,
    fix_version: fixVersion,
    state,
    reversibility_verdict: reversibilityVerdict,
    telemetry_json: telemetry ? JSON.stringify(telemetry) : null,
    dual_gate_pass_count: 0,
  });
}

export async function getSoakEvent(soakId) {
  const rows = await select(
    `SELECT * FROM \`deploy_soak_events\` WHERE \`soak_id\` = ${esc(soakId)}`
  );
  return rows[0] || null;
}

export async function updateSoakState(soakId, patch) {
  const allowed = ['state', 'reversibility_verdict', 'dual_gate_pass_count'];
  const sets = {};
  for (const k of allowed) if (patch[k] !== undefined) sets[k] = patch[k];
  if (patch.telemetry !== undefined) sets.telemetry_json = patch.telemetry ? JSON.stringify(patch.telemetry) : null;
  if (Object.keys(sets).length === 0) return;
  await update('deploy_soak_events', sets, `\`soak_id\` = ${esc(soakId)}`);
}

// --- custom_rules (Loop 3) ---
// phase: PRE_DEPLOY | POST_DEPLOY. engine: DETERMINISTIC_DSL |
// SEMANTIC_LLM. lifecycle_state: DRAFT | SHADOW | ACTIVE_BLOCKING |
// DEPRECATED. ruleSpec is a plain object, stored as JSON text.
export async function createRule({ ruleId, phase, engine, ruleSpec, originIncidentAri = null, createdBy = null }) {
  return insert('custom_rules', {
    rule_id: ruleId,
    phase,
    engine,
    lifecycle_state: 'DRAFT',
    rule_spec_json: JSON.stringify(ruleSpec),
    origin_incident_ari: originIncidentAri,
    created_by: createdBy,
  });
}

export async function getRule(ruleId) {
  const rows = await select(
    `SELECT * FROM \`custom_rules\` WHERE \`rule_id\` = ${esc(ruleId)}`
  );
  return rows[0] || null;
}

export async function listRules(lifecycleState = null) {
  const where = lifecycleState ? `WHERE \`lifecycle_state\` = ${esc(lifecycleState)}` : '';
  return select(`SELECT * FROM \`custom_rules\` ${where} ORDER BY \`created_at\``);
}

export async function updateRuleLifecycle(ruleId, lifecycleState, promotedBy = null) {
  const sets = { lifecycle_state: lifecycleState };
  if (promotedBy) sets.promoted_by = promotedBy;
  await update('custom_rules', sets, `\`rule_id\` = ${esc(ruleId)}`);
}

export async function recordRuleOutcome(ruleId, isTruePositive) {
  const col = isTruePositive ? 'true_positives' : 'false_positives';
  await sql.executeRaw(
    `UPDATE \`custom_rules\` SET \`${col}\` = \`${col}\` + 1 WHERE \`rule_id\` = ${esc(ruleId)}`
  );
}
