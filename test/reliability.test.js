import test from 'node:test';
import assert from 'node:assert/strict';
import { partialVisibilityCheck, runRules } from '../src/rules/ruleEngine.js';
import { buildEvidenceXmlEnvelope } from '../src/llm/prompts.js';
import { runInlineAudit } from '../src/mcp/inlineAudit.js';

const issue = (versions) => ({
  evidenceId: 'E1', kind: 'ISSUE',
  content: { key: 'PAY-1', status: 'In Progress', priority: 'Low', assignee: { accountId: 'a' }, fixVersions: versions, description: '' },
});

test('R4: issue carrying audited + another version is not drift', () => {
  const { results } = runRules([issue(['v2.4.0', 'v2.5.0'])], { fixVersion: 'v2.4.0' });
  assert.equal(results.find((r) => r.checkId === 'R4-cross-version').verdict, 'READY');
  const drift = runRules([issue(['v2.5.0'])], { fixVersion: 'v2.4.0' }).results;
  assert.equal(drift.find((r) => r.checkId === 'R4-cross-version').verdict, 'BLOCKED');
});

test('partial visibility: truncated/skipped blocks READY, discovery notice does not', () => {
  assert.equal(partialVisibilityCheck({ truncated: false, skippedItems: [] }), null);
  assert.equal(partialVisibilityCheck({ skippedItems: [{ kind: 'CONFLUENCE_DISCOVERY', id: 'MOBL' }] }), null);
  assert.equal(partialVisibilityCheck({ truncated: true }).verdict, 'UNKNOWN');
  assert.equal(partialVisibilityCheck({ skippedItems: [{ kind: 'ISSUE', id: 'PAY-9' }] }).checkId, 'R7-partial-visibility');
  assert.equal(partialVisibilityCheck({ skippedItems: [{ kind: 'CONFLUENCE_SEARCH', id: 'PAY' }] }).verdict, 'UNKNOWN');
});

test('prompt envelope stays bounded on a 444-item bundle, all IDs present', () => {
  const items = Array.from({ length: 444 }, (_, i) => ({
    evidenceId: `E${i + 1}`, kind: 'ISSUE', summary: 's', rawExcerpt: 'x'.repeat(6000),
  }));
  const xml = buildEvidenceXmlEnvelope(items);
  assert.ok(xml.length < 90000, `envelope ${xml.length} chars`);
  assert.ok(xml.includes('id="E444"'));
  const small = buildEvidenceXmlEnvelope(items.slice(0, 28));
  assert.ok(small.includes('x'.repeat(2000)));
});

test('inline audit carries partial-visibility UNKNOWN and projectKey', async () => {
  const created = [];
  const ran = await runInlineAudit(
    { fixVersion: 'v1', projectKey: 'PAY' },
    {
      createAudit: async (a) => created.push(a),
      updateAudit: async () => {},
      crawlFixVersion: async () => ({ items: [], bundleSha256: 'b', truncated: true, skippedItems: [] }),
      clearEvidence: async () => {}, addEvidenceItem: async () => {},
      clearGateResults: async () => {}, addGateResult: async () => {},
      runRules: () => ({ results: [{ checkId: 'R1', verdict: 'READY' }] }),
      partialVisibilityCheck,
    }
  );
  assert.equal(created[0].projectKey, 'PAY');
  assert.equal(ran.verdict, 'UNKNOWN');
  assert.ok(ran.checks.some((c) => c.checkId === 'R7-partial-visibility'));
});
