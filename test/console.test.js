// ShipGate — Offline unit tests for SHIP-27 Console backend helpers:
// 1. 1-Click Judge Sandbox demo seeder (`blocked` 28-item PAY & `clean` READY)
// 2. Commit-time authorization (`commit_token` bound to `bundle_sha256`) for waivers
// 3. Live Stage 4 evidence ablation on stored Forge SQL audits
// 4. Compliance Policy Packs (Forge KVS persistence with in-memory store mock)

import test from 'node:test';
import assert from 'node:assert/strict';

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

test('SHIP-27: recordWaiverWithCommitToken enforces future expiry & bundle_sha256 binding', async () => {
  const dal = createMemoryDal();
  const report = await seedDemoScenario({ scenario: 'blocked', dal });

  // 1. Valid future waiver succeeds and mints+consumes commit_token.
  const okRes = await recordWaiverWithCommitToken({
    auditId: report.audit_id,
    checkId: 'R5-stub-runbook',
    approverAccountId: 'acc-omkar',
    compensatingControl: '5% canary cap with automated 5xx alert kill-switch',
    expiresAt: '2027-01-15T23:59:59Z',
    expectedBundleSha256: report.bundle_sha256,
    dal,
    now: new Date('2026-12-10T00:00:00Z'),
  });

  assert.equal(okRes.ok, true);
  assert.equal(okRes.waiver.status, 'ACTIVE');
  assert.equal(okRes.waiver.check_id, 'R5-stub-runbook');
  assert.ok(okRes.commitTokenPreview.startsWith('ct-'));

  const saved = await dal.listWaivers(report.audit_id);
  assert.equal(saved.length, 1);

  // 2. Past expiry date must be rejected fail-closed.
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
        now: new Date('2026-12-10T00:00:00Z'),
      }),
    /future date/i
  );

  // 3. Drifted bundle_sha256 must fail commit-time authorization.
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
        now: new Date('2026-12-10T00:00:00Z'),
      }),
    /bundle mismatch/i
  );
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
