import test from 'node:test';
import assert from 'node:assert/strict';
import { candidateProjectKey, normalizeFixVersion } from '../src/mcp/versionResolve.js';

test('strips project prefix using version list suffix match', () => {
  assert.deepEqual(normalizeFixVersion('MOBL Version 1.0', 'MOBL', ['Version 1.0']),
    { fixVersion: 'Version 1.0', projectKey: 'MOBL', normalized: true });
});
test('infers project key from prefixed version', () => {
  assert.equal(candidateProjectKey('MOBL Version 1.0'), 'MOBL');
  assert.equal(normalizeFixVersion('MOBL Version 1.0', null, ['Version 1.0']).fixVersion, 'Version 1.0');
});
test('exact match wins even if version starts with key', () => {
  assert.equal(normalizeFixVersion('MOBL Version 1.0', 'MOBL', ['MOBL Version 1.0', 'Version 1.0']).fixVersion, 'MOBL Version 1.0');
});
test('strips known prefix when version list unavailable', () => {
  assert.equal(normalizeFixVersion('MOBL: Version 1.0', 'MOBL', []).fixVersion, 'Version 1.0');
});
test('does not mangle normal version names', () => {
  assert.equal(normalizeFixVersion('Payments API v2.4.0', 'PAY', ['Payments API v2.4.0']).fixVersion, 'Payments API v2.4.0');
  assert.equal(normalizeFixVersion('Gamma', 'PLAT', ['Gamma', 'Beta']).fixVersion, 'Gamma');
});
test('longest suffix wins', () => {
  assert.equal(normalizeFixVersion('MOBL Mobile Version 1.0', 'MOBL', ['Version 1.0', 'Mobile Version 1.0']).fixVersion, 'Mobile Version 1.0');
});
