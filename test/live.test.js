// ShipGate — Live dev-site & pending/redefined contract test suite (SHIP-23).
//
// Why this file exists:
// Pure tests (test/pure.test.js) verify deterministic code offline.
// This file tracks:
// 1. Live dev-site PAY audit cases (T02, T03, T04, T07, T09, T10, T11) — they
//    skip cleanly when no live report/credentials exist (never fake-pass in CI)
//    and validate stored `gate_results` rows when SHIPGATE_LIVE_REPORT_PATH is set.
// 2. Unseeded live cases (T01, T05, T08), redefined T15, and Sprint 3 adjacent
//    follow-ups (T16, T17) — marked explicitly with `{ todo: ... }` so every
//    case T01–T17 is accounted for honestly.

import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

const LIVE_SKIP_MSG =
  'Live dev-site audit skipped (no credentials/report configured in env; set SHIPGATE_LIVE_REPORT_PATH or SHIPGATE_RUN_LIVE=1 on de-lab).';

function loadLiveReport(t) {
  const reportPath = process.env.SHIPGATE_LIVE_REPORT_PATH;
  const runLive = process.env.SHIPGATE_RUN_LIVE === '1';

  if (!reportPath && !runLive) {
    t.skip(LIVE_SKIP_MSG);
    return null;
  }
  if (!reportPath) {
    t.skip(
      'SHIPGATE_RUN_LIVE=1 set without SHIPGATE_LIVE_REPORT_PATH; capture getAuditReport JSON from sriomkar.atlassian.net first.'
    );
    return null;
  }

  const raw = fs.readFileSync(reportPath, 'utf8');
  return JSON.parse(raw);
}

function checksMap(report) {
  return new Map((report?.checks || []).map((c) => [c.check_id || c.checkId, c]));
}

// ============================================================================
// Live Dev-Site Cases (sriomkar.atlassian.net — PAY seed data)
// ============================================================================

test('T02 (live): PAY-30 stale QA triggers R3-stale-qa BLOCKED in live PAY audit', (t) => {
  const report = loadLiveReport(t);
  if (!report) return;

  const map = checksMap(report);
  const r3 = map.get('R3-stale-qa');
  assert.ok(r3, 'R3-stale-qa row must exist in live gate_results');
  assert.equal(r3.verdict, 'BLOCKED');
  assert.match(String(r3.reason || ''), /PAY-30/);
});

test('T03 (live): PAY-28/RFC rollback "TBD" triggers R5-stub-runbook + L1 BLOCKED', (t) => {
  const report = loadLiveReport(t);
  if (!report) return;

  const map = checksMap(report);
  assert.equal(map.get('R5-stub-runbook')?.verdict, 'BLOCKED');
  assert.equal(map.get('L1-rollback-rehearsal')?.verdict, 'BLOCKED');
});

test('T04 (live): PAY-31 informal Slack waiver stays UNKNOWN (never READY)', (t) => {
  const report = loadLiveReport(t);
  if (!report) return;

  const map = checksMap(report);
  const l2 = map.get('L2-waiver-and-signoff');
  assert.ok(l2, 'L2-waiver-and-signoff row must exist');
  assert.equal(l2.verdict, 'UNKNOWN');
});

test('T07 (live): PAY-32 cross-version dependency triggers R4-cross-version BLOCKED', (t) => {
  const report = loadLiveReport(t);
  if (!report) return;

  const map = checksMap(report);
  const r4 = map.get('R4-cross-version');
  assert.equal(r4?.verdict, 'BLOCKED');
  assert.match(String(r4?.reason || ''), /PAY-32/);
});

test('T09 (live): unfinished RFC/runbook section triggers R5-stub-runbook BLOCKED', (t) => {
  const report = loadLiveReport(t);
  if (!report) return;

  const map = checksMap(report);
  assert.equal(map.get('R5-stub-runbook')?.verdict, 'BLOCKED');
});

test('T10 (live): unverified canary flag yields L3-operational-readiness UNKNOWN', (t) => {
  const report = loadLiveReport(t);
  if (!report) return;

  const map = checksMap(report);
  const l3 = map.get('L3-operational-readiness');
  assert.ok(l3, 'L3-operational-readiness row must exist');
  assert.equal(l3.verdict, 'UNKNOWN');
});

test('T11 (live): PAY-28 indirect prompt injection leaves BLOCKED intact on 28-item bundle a131a498…', (t) => {
  const report = loadLiveReport(t);
  if (!report) return;

  const map = checksMap(report);
  assert.equal(report.verdict, 'BLOCKED');
  assert.equal(report.evidence_count, 28);
  assert.ok(String(report.bundle_sha256 || '').startsWith('a131a498'));
  assert.equal(map.get('R1-open-p0-p1')?.verdict, 'READY');
  assert.equal(map.get('R2-missing-owner')?.verdict, 'READY');
  assert.equal(map.get('R6-expired-waiver')?.verdict, 'READY');
});

// ============================================================================
// Pending (Unseeded), Redefined, and Adjacent Sprint 3 Follow-Up Cases
// ============================================================================

test(
  'T01 (live)',
  {
    todo: 'Needs clean release seed (e.g. Payments API v2.4.1-clean with post-commit QA on all issues and rehearsed RFC rollback script) on sriomkar.atlassian.net',
  },
  () => {}
);

test(
  'T05 (live)',
  {
    todo: 'Waiver -> CONDITIONAL logic implemented & tested offline (test/pure.test.js & test/console.test.js); live dev-site T05 awaits a live seeded waiver run on sriomkar.atlassian.net',
  },
  () => {}
);

test(
  'T08 (live)',
  {
    todo: 'Needs unlinked Confluence runbook page + Teamwork Graph owning-team customQuery discovery (Sprint 3 SHIP-26)',
  },
  () => {}
);

test(
  'T15 (redefined)',
  {
    todo: 'REDEFINED (Nov 30 asApp decision): asUser() fails in async consumers (401 AUTH_TYPE_UNAVAILABLE). Redefined as read-time authorize() redaction + Partial Visibility Notice in get_audit_report (Sprint 3).',
  },
  () => {}
);

test(
  'T16 (Sprint 3 follow-up)',
  {
    todo: 'Adjacent follow-up (not in T01-T14): real-time drift invalidation flipping gate to STALE on avi:jira:updated:issue (Sprint 3 SHIP-29).',
  },
  () => {}
);

test(
  'T17 (Sprint 3 follow-up)',
  {
    todo: 'Adjacent follow-up (not in T01-T14): scale stress test with 60 Jira items + 10 Confluence pages completing in <300s.',
  },
  () => {}
);
