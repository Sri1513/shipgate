// ShipGate — Offline unit tests for SHIP-27 Console backend helpers:
// 1. 1-Click Judge Sandbox demo seeder (`blocked` 28-item PAY & `clean` READY)
// 2. Commit-time authorization (`commit_token` bound to `bundle_sha256`) for waivers
// 3. Live Stage 4 evidence ablation on stored Forge SQL audits
// 4. Compliance Policy Packs (Forge KVS persistence with in-memory store mock)

import test from 'node:test';
import assert from 'node:assert/strict';

import api from '@forge/api';
import { buildFallbackCql, crawlFixVersion } from '../src/crawler/crawlFixVersion.js';
import {
  buildVisibilityNotice,
  getAuditVisibility,
  saveAuditVisibility,
} from '../src/storage/auditMetadata.js';
import {
  DEFAULT_POLICY_PACK_ID,
  getActivePolicyPack,
  listPolicyPacks,
  setActivePolicyPack,
} from '../src/storage/policyPacks.js';
import {
  recordWaiverWithCommitToken,
  runLiveAblationOnAudit,
  seedDemoScenario,
} from '../src/seeder/seedDemoAudit.js';

// Build an in-memory mock matching src/storage/dal.js signatures for offline tests.
function createMemoryDal() {
  const audits = new Map();
  const evidence = new Map();
  const gates = new Map();
  const waivers = new Map();
  const tokens = new Map();

  return {
    async createAudit({ auditId, fixVersion, bundleSha256 = null }) {
      const row = {
        audit_id: auditId,
        fix_version: fixVersion,
        status: 'QUEUED',
        bundle_sha256: bundleSha256,
        verdict: null,
        created_at: new Date().toISOString(),
      };
      audits.set(auditId, row);
      return row;
    },
    async getAudit(auditId) {
      return audits.get(auditId) || null;
    },
    async updateAudit(auditId, patch) {
      const cur = audits.get(auditId);
      if (cur) audits.set(auditId, { ...cur, ...patch });
    },
    async clearEvidence(auditId) {
      evidence.set(auditId, []);
    },
    async addEvidenceItem({ auditId, evidenceId, kind, sourceAri, summary, rawExcerpt, sha256 }) {
      const list = evidence.get(auditId) || [];
      list.push({
        audit_id: auditId,
        evidence_id: evidenceId,
        kind,
        source_ari: sourceAri,
        summary,
        raw_excerpt: rawExcerpt,
        sha256,
      });
      evidence.set(auditId, list);
    },
    async listEvidence(auditId) {
      return [...(evidence.get(auditId) || [])];
    },
    async clearGateResults(auditId) {
      gates.set(auditId, []);
    },
    async addGateResult({ auditId, checkId, verdict, reason, ownerAccountId = null, evidenceIds = [] }) {
      const list = gates.get(auditId) || [];
      list.push({
        audit_id: auditId,
        check_id: checkId,
        verdict,
        reason,
        owner_account_id: ownerAccountId,
        evidence_ids: JSON.stringify(evidenceIds),
      });
      gates.set(auditId, list);
    },
    async listGateResults(auditId) {
      return [...(gates.get(auditId) || [])];
    },
    async updateGateResult(auditId, checkId, patch) {
      const list = gates.get(auditId) || [];
      for (let i = 0; i < list.length; i += 1) {
        if (list[i].check_id === checkId) {
          list[i] = { ...list[i], ...patch };
        }
      }
      gates.set(auditId, list);
    },
    async createWaiver({ waiverId, auditId, checkId, approverAccountId, compensatingControl, expiresAt }) {
      const row = {
        waiver_id: waiverId,
        audit_id: auditId,
        check_id: checkId,
        approver_account_id: approverAccountId,
        compensating_control: compensatingControl,
        expires_at: expiresAt,
        status: 'ACTIVE',
      };
      const list = waivers.get(auditId) || [];
      list.push(row);
      waivers.set(auditId, list);
      return row;
    },
    async listWaivers(auditId) {
      return [...(waivers.get(auditId) || [])];
    },
    async createCommitToken({ token, auditId, bundleSha256, action, expiresAt, createdBy }) {
      const row = {
        token,
        audit_id: auditId,
        bundle_sha256: bundleSha256,
        action,
        expires_at: expiresAt,
        created_by: createdBy,
        used_at: null,
      };
      tokens.set(token, row);
      return row;
    },
    async consumeCommitToken(token, bundleSha256) {
      const row = tokens.get(token);
      if (!row) return { ok: false, reason: 'unknown token' };
      if (row.used_at) return { ok: false, reason: 'token already used' };
      if (row.bundle_sha256 !== bundleSha256) return { ok: false, reason: 'bundle mismatch' };
      row.used_at = new Date().toISOString();
      return { ok: true, auditId: row.audit_id, action: row.action };
    },
  };
}

test('SHIP-27: seedDemoScenario("blocked") persists 28-item BLOCKED PAY audit via real Stage 2 + Stage 4', async () => {
  const dal = createMemoryDal();
  const report = await seedDemoScenario({ scenario: 'blocked', dal });

  assert.equal(report.status, 'COMPLETE');
  assert.equal(report.verdict, 'BLOCKED');
  assert.equal(report.evidence_count, 28);
  assert.equal(report.checks.length, 9);

  const byId = new Map(report.checks.map((c) => [c.check_id, c]));
  assert.equal(byId.get('R1-open-p0-p1').verdict, 'READY');
  assert.equal(byId.get('R2-missing-owner').verdict, 'READY');
  assert.equal(byId.get('R3-stale-qa').verdict, 'BLOCKED');
  assert.equal(byId.get('R4-cross-version').verdict, 'BLOCKED');
  assert.equal(byId.get('R5-stub-runbook').verdict, 'BLOCKED');
  assert.equal(byId.get('R6-expired-waiver').verdict, 'READY');
  assert.equal(byId.get('L1-rollback-rehearsal').verdict, 'BLOCKED');
  assert.equal(byId.get('L2-waiver-and-signoff').verdict, 'UNKNOWN');
  assert.equal(byId.get('L3-operational-readiness').verdict, 'UNKNOWN');
});

test('SHIP-27: seedDemoScenario("clean") produces READY and live ablation of [E4] flips READY -> UNKNOWN', async () => {
  const dal = createMemoryDal();
  const report = await seedDemoScenario({ scenario: 'clean', dal });

  assert.equal(report.status, 'COMPLETE');
  assert.equal(report.verdict, 'READY');
  assert.equal(report.evidence_count, 6);

  const ablation = await runLiveAblationOnAudit({
    auditId: report.audit_id,
    targetEvidenceIds: ['E4'],
    dal,
  });

  assert.equal(ablation.baselineVerdict, 'READY');
  assert.equal(ablation.ablatedVerdict, 'UNKNOWN');
  assert.equal(ablation.flippedFromReady, true);
  assert.equal(ablation.removedCount, 1);
  assert.notEqual(ablation.baselineBundleSha256, ablation.ablatedBundleSha256);
  assert.equal(ablation.affectedChecks.length, 1);
  assert.equal(ablation.affectedChecks[0].checkId, 'L1-rollback-rehearsal');
  assert.equal(ablation.affectedChecks[0].afterVerdict, 'UNKNOWN');
});

test('SHIP-27 / T05: recordWaiverWithCommitToken validates checkId, flips check -> CONDITIONAL, and honors bundle binding', async () => {
  const dal = createMemoryDal();
  const report = await seedDemoScenario({ scenario: 'blocked', dal });
  const now = new Date('2026-12-10T00:00:00Z');

  // 1. Bogus checkId must be rejected against the 9 canonical check IDs.
  await assert.rejects(
    () =>
      recordWaiverWithCommitToken({
        auditId: report.audit_id,
        checkId: 'BOGUS-CHECK-99',
        approverAccountId: 'acc-omkar',
        compensatingControl: '5% canary cap with automated 5xx alert kill-switch',
        expiresAt: '2027-01-15T23:59:59Z',
        expectedBundleSha256: report.bundle_sha256,
        dal,
        now,
      }),
    /Invalid checkId/i
  );

  // 2. Valid future waiver succeeds, mints+consumes commit_token, and flips R5 -> CONDITIONAL.
  const okRes = await recordWaiverWithCommitToken({
    auditId: report.audit_id,
    checkId: 'R5-stub-runbook',
    approverAccountId: 'acc-omkar',
    compensatingControl: '5% canary cap with automated 5xx alert kill-switch',
    expiresAt: '2027-01-15T23:59:59Z',
    expectedBundleSha256: report.bundle_sha256,
    dal,
    now,
  });

  assert.equal(okRes.ok, true);
  assert.equal(okRes.waiver.status, 'ACTIVE');
  assert.equal(okRes.waiver.check_id, 'R5-stub-runbook');
  assert.ok(okRes.commitTokenPreview.startsWith('ct-'));
  // Other blockers (R3/R4/L1) remain open, so overall audit verdict is still BLOCKED.
  assert.equal(okRes.updatedVerdict, 'BLOCKED');

  const gatesAfterOne = await dal.listGateResults(report.audit_id);
  const r5Row = gatesAfterOne.find((g) => g.check_id === 'R5-stub-runbook');
  assert.equal(r5Row.verdict, 'CONDITIONAL');
  assert.match(r5Row.reason, new RegExp(okRes.waiver.waiver_id));
  assert.match(r5Row.reason, /acc-omkar/);
  assert.match(r5Row.reason, /2027-01-15/);

  // 3. Waiving all remaining BLOCKED/UNKNOWN checks flips the overall audit verdict to CONDITIONAL.
  for (const remainingId of [
    'R3-stale-qa',
    'R4-cross-version',
    'L1-rollback-rehearsal',
    'L2-waiver-and-signoff',
    'L3-operational-readiness',
  ]) {
    await recordWaiverWithCommitToken({
      auditId: report.audit_id,
      checkId: remainingId,
      approverAccountId: 'acc-omkar',
      compensatingControl: 'Time-boxed release exception approved by engineering lead',
      expiresAt: '2027-01-15T23:59:59Z',
      expectedBundleSha256: report.bundle_sha256,
      dal,
      now,
    });
  }
  const finalAudit = await dal.getAudit(report.audit_id);
  assert.equal(finalAudit.verdict, 'CONDITIONAL');

  // 4. Past expiry date must be rejected fail-closed.
  await assert.rejects(
    () =>
      recordWaiverWithCommitToken({
        auditId: report.audit_id,
        checkId: 'R3-stale-qa',
        approverAccountId: 'acc-omkar',
        compensatingControl: 'Manual smoke test in staging',
        expiresAt: '2026-12-01T00:00:00Z',
        expectedBundleSha256: report.bundle_sha256,
        dal,
        now,
      }),
    /future date/i
  );

  // 5. Drifted bundle_sha256 must fail commit-time authorization.
  await assert.rejects(
    () =>
      recordWaiverWithCommitToken({
        auditId: report.audit_id,
        checkId: 'R3-stale-qa',
        approverAccountId: 'acc-omkar',
        compensatingControl: 'Manual smoke test in staging',
        expiresAt: '2027-01-15T23:59:59Z',
        expectedBundleSha256: 'drifted-bundle-hash-0000',
        dal,
        now,
      }),
    /bundle mismatch/i
  );
});

test('SHIP-27: Partial Visibility Notice surfaces unreadable linked items (403) without crashing crawl', async (t) => {
  // 1. Pure notice builder & KVS persistence check.
  assert.equal(buildVisibilityNotice({ truncated: false, skippedItems: [] }), null);
  const mem = new Map();
  const mockStore = {
    async get(k) { return mem.get(k); },
    async set(k, v) { mem.set(k, v); },
  };
  const saved = await saveAuditVisibility(
    'audit-partial-1',
    { truncated: false, skippedItems: [{ kind: 'ISSUE', id: 'SEC-99', reason: 'HTTP 403' }] },
    mockStore
  );
  assert.match(saved.notice, /Partial Visibility Notice/);
  assert.equal(saved.skippedCount, 1);

  const loaded = await getAuditVisibility('audit-partial-1', mockStore);
  assert.equal(loaded.skippedCount, 1);
  assert.equal(loaded.skippedItems[0].id, 'SEC-99');

  // 2. Live crawler path: HTTP 403 on a level-2 linked issue is recorded in skippedItems (not thrown).
  const textDoc = (text) => ({
    type: 'doc',
    version: 1,
    content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
  });
  t.mock.method(api, 'asApp', () => ({
    requestJira: async (routeVal) => {
      const path = String(routeVal?.value_ ?? routeVal);
      if (path.includes('/search/jql')) {
        return {
          ok: true,
          json: async () => ({
            isLast: true,
            issues: [
              {
                key: 'PAY-17',
                self: 'https://sriomkar.atlassian.net/rest/api/3/issue/PAY-17',
                fields: {
                  summary: 'Epic linking to restricted security issue',
                  status: { name: 'Done' },
                  priority: { name: 'Medium' },
                  assignee: { accountId: 'u1', displayName: 'Priya' },
                  fixVersions: [{ name: 'Payments API v2.4.0' }],
                  description: textDoc('QA verified: 2026-11-20\nLast commit: 2026-11-19'),
                  comment: { comments: [] },
                  issuelinks: [{ outwardIssue: { key: 'SEC-99' } }],
                },
              },
            ],
          }),
        };
      }
      if (path.includes('/issue/SEC-99')) {
        return { ok: false, status: 403 };
      }
      if (path.endsWith('/remotelink')) {
        return { ok: true, json: async () => [] };
      }
      throw new Error(`Unexpected Jira mock path: ${path}`);
    },
    requestConfluence: async () => ({
      ok: true,
      json: async () => ({ results: [] }),
    }),
  }));

  const crawled = await crawlFixVersion({ fixVersion: 'Payments API v2.4.0', projectKey: 'PAY' });
  const unreadable = crawled.skippedItems.filter((s) => s.kind !== 'CONFLUENCE_DISCOVERY');
  assert.equal(unreadable.length, 1);
  assert.equal(unreadable[0].id, 'SEC-99');
  assert.equal(unreadable[0].reason, 'HTTP 403');
  assert.match(buildVisibilityNotice({ truncated: crawled.truncated, skippedItems: crawled.skippedItems }), /Partial Visibility Notice/);
});

test('SHIP-27: Policy Packs list defaults and persist switches in KVS mock', async () => {
  const mem = new Map();
  const mockStore = {
    async get(k) {
      return mem.get(k);
    },
    async set(k, v) {
      mem.set(k, v);
    },
  };

  const packs = listPolicyPacks();
  assert.equal(packs.length, 3);

  const initial = await getActivePolicyPack(mockStore);
  assert.equal(initial.activePackId, DEFAULT_POLICY_PACK_ID);

  const updated = await setActivePolicyPack('fintech-pci', mockStore);
  assert.equal(updated.activePackId, 'fintech-pci');
  assert.equal((await getActivePolicyPack(mockStore)).activePackId, 'fintech-pci');

  await assert.rejects(() => setActivePolicyPack('nonexistent-pack', mockStore), /Unknown policy pack/);
});

// --- Confluence discovery fallback (MOBL project vs MD space) ---

function decodeRoute(routeVal) {
  const raw = String(routeVal?.value_ ?? routeVal);
  try { return decodeURIComponent(raw); } catch { return raw; }
}

function mockCrawlApi(t, { spaceResults, fallbackResults, fallbackStatus = 200 }) {
  const calls = { confluence: [], jira: [] };
  t.mock.method(api, 'asApp', () => ({
    requestJira: async (routeVal) => {
      const path = decodeRoute(routeVal);
      calls.jira.push(path);
      if (path.includes('/search/jql')) {
        return { ok: true, json: async () => ({ isLast: true, issues: [] }) };
      }
      if (path.includes('/project/MOBL')) {
        return { ok: true, json: async () => ({ key: 'MOBL', name: 'Mobile Dev' }) };
      }
      throw new Error(`Unexpected Jira mock path: ${path}`);
    },
    requestConfluence: async (routeVal) => {
      const path = decodeRoute(routeVal);
      calls.confluence.push(path);
      if (path.includes('space=MOBL')) {
        return { ok: true, json: async () => ({ results: spaceResults }) };
      }
      if (path.includes('text ~')) {
        if (fallbackStatus !== 200) return { ok: false, status: fallbackStatus };
        return { ok: true, json: async () => ({ results: fallbackResults }) };
      }
      throw new Error(`Unexpected Confluence mock path: ${path}`);
    },
  }));
  return calls;
}

const runbookPage = {
  id: '777',
  title: 'DevOps Runbooks',
  _links: { self: 'https://one-atlas-zrzk.atlassian.net/wiki/rest/api/content/777' },
  body: { storage: { value: '<h1>Rollback</h1><p>Rehearsed rollback steps for Mobile Dev.</p>' } },
};

test('discovery fallback: empty space falls back to text search incl. project name', async (t) => {
  const calls = mockCrawlApi(t, { spaceResults: [], fallbackResults: [runbookPage] });
  const crawled = await crawlFixVersion({ fixVersion: 'Version 1.0', projectKey: 'MOBL' });

  assert.equal(crawled.discovery.fallbackUsed, true);
  assert.equal(crawled.discovery.fallbackPages, 1);
  assert.equal(crawled.counts.pages, 1);
  const pageItems = crawled.items.filter((i) => i.kind.startsWith('PAGE'));
  assert.equal(pageItems.length, 1);
  assert.equal(pageItems[0].content.title, 'DevOps Runbooks');
  assert.equal(pageItems[0].content.viaDiscoveryFallback, true);

  const fallbackCall = calls.confluence.find((p) => p.includes('text ~'));
  assert.ok(fallbackCall, 'fallback CQL search was issued');
  assert.match(fallbackCall, /text ~ "Version 1\.0"/);
  assert.match(fallbackCall, /text ~ "MOBL"/);
  assert.match(fallbackCall, /text ~ "Mobile Dev"/);

  const notice = buildVisibilityNotice({ truncated: crawled.truncated, skippedItems: crawled.skippedItems });
  assert.match(notice, /Confluence discovery: space MOBL returned no pages; text-search fallback found 1 page/);
});

test('discovery fallback: non-empty space never triggers fallback', async (t) => {
  const calls = mockCrawlApi(t, { spaceResults: [runbookPage], fallbackResults: [] });
  const crawled = await crawlFixVersion({ fixVersion: 'Version 1.0', projectKey: 'MOBL' });

  assert.equal(crawled.discovery.fallbackUsed, false);
  assert.equal(crawled.counts.pages, 1);
  assert.equal(calls.confluence.filter((p) => p.includes('text ~')).length, 0);
  assert.equal(crawled.skippedItems.filter((s) => s.kind === 'CONFLUENCE_DISCOVERY').length, 0);
});

test('discovery fallback: fallback failure fails closed, audit still completes', async (t) => {
  mockCrawlApi(t, { spaceResults: [], fallbackResults: [], fallbackStatus: 500 });
  const crawled = await crawlFixVersion({ fixVersion: 'Version 1.0', projectKey: 'MOBL' });

  assert.equal(crawled.discovery.fallbackUsed, true);
  assert.equal(crawled.counts.pages, 0);
  const discovery = crawled.skippedItems.filter((s) => s.kind === 'CONFLUENCE_DISCOVERY');
  assert.ok(discovery.some((s) => /fallback failed: HTTP 500/.test(s.reason)));
  assert.match(
    buildVisibilityNotice({ truncated: crawled.truncated, skippedItems: crawled.skippedItems }),
    /Partial Visibility Notice/
  );
});

test('buildFallbackCql: dedupes, strips quote breakout, null on no terms', () => {
  assert.equal(
    buildFallbackCql(['Version 1.0', 'MOBL', 'mobl', '', null]),
    'type=page AND (text ~ "Version 1.0" OR text ~ "MOBL") ORDER BY lastmodified DESC'
  );
  assert.equal(
    buildFallbackCql(['x" OR type=user']),
    'type=page AND (text ~ "x OR type=user") ORDER BY lastmodified DESC'
  );
  assert.equal(buildFallbackCql(['', null, undefined]), null);
});
