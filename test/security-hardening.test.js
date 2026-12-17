// ShipGate — Dec 17 Marketplace security hardening tests.
// Covers: authorize-before-asApp gate (AMS-83711), Teamwork Graph
// 503 degradation, app.rovo metadata limits (enforced Jan 5 2027).
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import {
  authorizeProjectBrowse,
  browsePermissionGranted,
} from '../src/security/authorizeProject.js';
import {
  isGraphRateLimited,
  summarizeGraphOutcome,
} from '../src/graph/graphDegrade.js';

function fakeDeps({ projectStatus = 200, projectId = 10001, authorizeResult, authorizeThrows = false } = {}) {
  return {
    api: {
      asUser: () => ({
        requestJira: async () => ({
          ok: projectStatus === 200,
          status: projectStatus,
          json: async () => ({ id: String(projectId), key: 'PAY' }),
        }),
      }),
    },
    authorize: () => ({
      onJira: async () => {
        if (authorizeThrows) throw new Error('no user context');
        return authorizeResult;
      },
    }),
  };
}

test('authorize: BROWSE_PROJECTS on exact project id grants', async () => {
  const res = await authorizeProjectBrowse('PAY', fakeDeps({
    authorizeResult: [{ permission: 'BROWSE_PROJECTS', projects: [10001] }],
  }));
  assert.equal(res.authorized, true);
  assert.equal(res.projectId, '10001');
});

test('authorize: permission for a different project denies (fail-closed)', async () => {
  const res = await authorizeProjectBrowse('PAY', fakeDeps({
    authorizeResult: [{ permission: 'BROWSE_PROJECTS', projects: [99999] }],
  }));
  assert.equal(res.authorized, false);
});

test('authorize: empty bulk-permissions result denies', async () => {
  const res = await authorizeProjectBrowse('PAY', fakeDeps({ authorizeResult: [] }));
  assert.equal(res.authorized, false);
});

test('authorize: project not visible to user denies before authorize call', async () => {
  const res = await authorizeProjectBrowse('PAY', fakeDeps({ projectStatus: 404 }));
  assert.equal(res.authorized, false);
  assert.match(res.reason, /not visible/);
});

test('authorize: thrown error (no user context) denies, never passes', async () => {
  const res = await authorizeProjectBrowse('PAY', fakeDeps({ authorizeThrows: true }));
  assert.equal(res.authorized, false);
  assert.match(res.reason, /Authorization check failed/);
});

test('browsePermissionGranted: single-object result shape also handled', () => {
  assert.equal(
    browsePermissionGranted({ permission: 'BROWSE_PROJECTS', projects: ['10001'] }, 10001),
    true
  );
  assert.equal(browsePermissionGranted(null, 10001), false);
  assert.equal(
    browsePermissionGranted([{ permission: 'EDIT_ISSUES', projects: [10001] }], 10001),
    false
  );
});

test('graph: 503 / 429 / PERMISSION_RATE_LIMITED classify as rate-limited', () => {
  assert.equal(isGraphRateLimited(503, ''), true);
  assert.equal(isGraphRateLimited(429, ''), true);
  assert.equal(isGraphRateLimited(200, 'PERMISSION_RATE_LIMITED'), true);
  assert.equal(isGraphRateLimited(200, ''), false);
  assert.equal(isGraphRateLimited(500, 'boom'), false);
});

test('graph: outcome degrades on rate limit, errors only when all fail', () => {
  assert.equal(
    summarizeGraphOutcome({ queried: 10, hierarchies: 3, errors: 1, rateLimited: true }),
    'degraded'
  );
  assert.equal(
    summarizeGraphOutcome({ queried: 10, hierarchies: 0, errors: 1, rateLimited: true }),
    'degraded'
  );
  assert.equal(
    summarizeGraphOutcome({ queried: 2, hierarchies: 0, errors: 2, rateLimited: false }),
    'error'
  );
  assert.equal(
    summarizeGraphOutcome({ queried: 2, hierarchies: 2, errors: 0, rateLimited: false }),
    'ok'
  );
});

test('manifest: app.rovo metadata within Jan 5 2027 limits', () => {
  const manifest = fs.readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8');
  const tag = manifest.match(/^\s+tag:\s*(\S+)$/m)?.[1];
  const description = manifest.match(/^\s+description:\s*(.+)$/m)?.[1]?.trim();
  const keywordsLine = manifest.match(/^\s+keywords:\s*\[(.+)\]$/m)?.[1];
  assert.ok(tag && tag.length <= 8, `tag ${tag} exceeds 8 chars`);
  assert.ok(description && description.length <= 100, 'description exceeds 100 chars');
  const keywords = keywordsLine.split(',').map((k) => k.trim().replace(/^"|"$/g, ''));
  const combined = keywords.join('').length;
  assert.ok(combined <= 50, `keywords combined ${combined} exceeds 50 chars`);
});
