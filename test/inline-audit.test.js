import test from 'node:test';
import assert from 'node:assert/strict';
import { inlineVerdict, runInlineAudit } from '../src/mcp/inlineAudit.js';

function fakeDeps(ruleResults) {
  const store = { audits: [], evidence: [], gates: [] };
  return {
    store,
    now: () => 123,
    createAudit: async (a) => store.audits.push({ ...a, status: 'QUEUED' }),
    updateAudit: async (id, patch) => Object.assign(store.audits.find((a) => a.audit_id === id || a.auditId === id), patch),
    crawlFixVersion: async () => ({
      items: [{ evidence_id: 'E1', kind: 'ISSUE', summary: 'PAY-30: x' }],
      bundleSha256: 'abc',
      truncated: false,
      skippedItems: [],
    }),
    clearEvidence: async () => { store.evidence = []; },
    addEvidenceItem: async (i) => store.evidence.push(i),
    clearGateResults: async () => { store.gates = []; },
    addGateResult: async (g) => store.gates.push(g),
    runRules: () => ({ results: ruleResults }),
  };
}

test('inlineVerdict: BLOCKED rule proves BLOCKED', () => {
  assert.equal(inlineVerdict([{ verdict: 'READY' }, { verdict: 'BLOCKED' }]), 'BLOCKED');
});

test('inlineVerdict: rules alone never prove READY (fail-closed UNKNOWN)', () => {
  assert.equal(inlineVerdict([{ verdict: 'READY' }, { verdict: 'READY' }]), 'UNKNOWN');
  assert.equal(inlineVerdict([]), 'UNKNOWN');
});

test('runInlineAudit persists audit+evidence+gates and returns BLOCKED', async () => {
  const deps = fakeDeps([{ check_id: 'R3', verdict: 'BLOCKED', reason: 'stale', evidence_ids: ['E1'] }]);
  const out = await runInlineAudit({ fixVersion: 'Payments API v2.4.0', projectKey: 'PAY' }, deps);
  assert.equal(out.verdict, 'BLOCKED');
  assert.equal(out.status, 'COMPLETE');
  assert.equal(out.evidence_count, 1);
  assert.equal(out.llm_checks_run, false);
  assert.equal(deps.store.evidence.length, 1);
  assert.equal(deps.store.gates.length, 1);
});

test('runInlineAudit failure marks FAILED and throws', async () => {
  const deps = fakeDeps([]);
  deps.crawlFixVersion = async () => { throw new Error('crawl down'); };
  await assert.rejects(() => runInlineAudit({ fixVersion: 'v1', projectKey: 'PAY' }, deps), /crawl down/);
  assert.equal(deps.store.audits[0].status, 'FAILED');
});
