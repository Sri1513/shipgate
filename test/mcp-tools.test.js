// ShipGate — offline tests for read-only MCP discovery/dependency
// tools (list_release_audits, get_release_dependencies).
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildDependencies,
  clampLimit,
  deriveProjectKey,
  getReleaseDependencies,
  listReleaseAudits,
} from '../src/mcp/releaseTools.js';

const audits = [
  {
    audit_id: 'spike-2',
    fix_version: 'Version 1.0',
    status: 'COMPLETE',
    verdict: 'BLOCKED',
    bundle_sha256: 'bbb',
    created_at: '2026-12-16T16:00:00Z',
    updated_at: '2026-12-16T16:01:00Z',
  },
  {
    audit_id: 'spike-1',
    fix_version: 'Payments API v2.4.0',
    status: 'COMPLETE',
    verdict: 'BLOCKED',
    bundle_sha256: 'aaa',
    created_at: '2026-12-16T15:00:00Z',
    updated_at: '2026-12-16T15:01:00Z',
  },
];

const evidenceByAudit = {
  'spike-2': [
    { evidence_id: 'E1', kind: 'ISSUE', summary: 'MOBL-29: Need rollback of last patch asap' },
    { evidence_id: 'E2', kind: 'ISSUE', summary: 'MOBL-36: Mobile release task' },
    { evidence_id: 'E3', kind: 'ISSUE', summary: 'ITO-416: Cross-project ops ticket' },
    { evidence_id: 'E4', kind: 'PAGE_SECTION', summary: 'DevOps Runbooks — Rollback: steps', source_ari: 'https://x/wiki/rest/api/content/777' },
  ],
  'spike-1': [
    { evidence_id: 'E1', kind: 'ISSUE', summary: 'PAY-30: Commit after QA sign-off' },
    { evidence_id: 'E2', kind: 'ISSUE', summary: 'PAY-32: Billing contract change' },
    { evidence_id: 'E3', kind: 'PAGE', summary: 'Payments API v2.4.0 RFC: Rollback TBD' },
  ],
};

const deps = {
  listRecentAudits: async (limit) => audits.slice(0, limit),
  listEvidence: async (auditId) => evidenceByAudit[auditId] || [],
  getAudit: async (auditId) => audits.find((a) => a.audit_id === auditId) || null,
  listAuditsByFixVersion: async (fixVersion) =>
    audits.filter((a) => a.fix_version === fixVersion),
  listGateResults: async () => [
    { check_id: 'R2-missing-owner', verdict: 'BLOCKED', reason: '7 unassigned', evidence_ids: '["E3"]' },
    { check_id: 'R1-open-p0-p1', verdict: 'READY', reason: 'ok', evidence_ids: '[]' },
  ],
};

test('deriveProjectKey: majority issue prefix, null without issue evidence', () => {
  assert.equal(deriveProjectKey(evidenceByAudit['spike-2']), 'MOBL');
  assert.equal(deriveProjectKey([{ kind: 'PAGE', summary: 'RFC' }]), null);
  assert.equal(deriveProjectKey([]), null);
});

test('clampLimit: bounds and fallback', () => {
  assert.equal(clampLimit(undefined), 15);
  assert.equal(clampLimit(0), 15);
  assert.equal(clampLimit(999), 50);
  assert.equal(clampLimit(3), 3);
});

test('listReleaseAudits: summaries with derived project + evidence count', async () => {
  const result = await listReleaseAudits({}, deps);
  assert.equal(result.count, 2);
  assert.deepEqual(
    result.audits.map((a) => [a.audit_id, a.project_key, a.evidence_count, a.verdict]),
    [
      ['spike-2', 'MOBL', 4, 'BLOCKED'],
      ['spike-1', 'PAY', 3, 'BLOCKED'],
    ]
  );
});

test('listReleaseAudits: projectKey filter + limit', async () => {
  const filtered = await listReleaseAudits({ projectKey: 'pay' }, deps);
  assert.equal(filtered.count, 1);
  assert.equal(filtered.audits[0].audit_id, 'spike-1');
  assert.equal(filtered.project_key_filter, 'PAY');

  const limited = await listReleaseAudits({ limit: 1 }, deps);
  assert.equal(limited.count, 1);
  assert.equal(limited.audits[0].audit_id, 'spike-2');
});

test('buildDependencies: cross-project, pages, blockers, typed link edges', () => {
  const result = buildDependencies({
    audit: audits[0],
    evidence: evidenceByAudit['spike-2'],
    checks: [
      { check_id: 'R2-missing-owner', verdict: 'BLOCKED', reason: '7 unassigned', evidence_ids: '["E3"]' },
    ],
    jiraIssues: [
      {
        key: 'MOBL-29',
        fields: {
          issuelinks: [
            {
              type: { name: 'Blocks', outward: 'blocks', inward: 'is blocked by' },
              outwardIssue: {
                key: 'ITO-416',
                fields: {
                  status: { name: 'To Do' },
                  fixVersions: [{ name: 'Version 2.0' }],
                },
              },
            },
            {
              type: { name: 'Relates', outward: 'relates to', inward: 'relates to' },
              inwardIssue: {
                key: 'MOBL-36',
                fields: { status: { name: 'Done' }, fixVersions: [{ name: 'Version 1.0' }] },
              },
            },
          ],
        },
      },
    ],
  });
  assert.equal(result.project_key, 'MOBL');
  assert.deepEqual(result.release_issues.map((i) => i.key), ['MOBL-29', 'MOBL-36']);
  assert.deepEqual(result.cross_project_issues.map((i) => i.key), ['ITO-416']);
  assert.equal(result.issue_link_edges.length, 2);
  assert.equal(result.issue_link_edges[0].relationship, 'blocks');
  assert.equal(result.issue_link_edges[0].cross_project, true);
  assert.equal(result.issue_link_edges[0].cross_version, true);
  assert.equal(result.issue_link_edges[1].cross_version, false);
  assert.equal(result.confluence_pages.length, 1);
  assert.deepEqual(result.blocking_checks[0].evidence_ids, ['E3']);
  assert.equal(result.counts.issue_link_edges, 2);
});

test('getReleaseDependencies: by fixVersion, live links + graph diagnostics pass through', async () => {
  const result = await getReleaseDependencies(
    { fixVersion: 'Version 1.0' },
    {
      ...deps,
      fetchReleaseIssues: async (projectKey, fixVersion) => {
        assert.equal(projectKey, 'MOBL');
        assert.equal(fixVersion, 'Version 1.0');
        return { issues: [{ key: 'MOBL-29', id: '10001', fields: { issuelinks: [] } }] };
      },
      fetchGraphHierarchy: async (keys) => ({
        status: 'ok',
        query: 'jiraWorkItemHierarchy',
        issues_queried: keys.length,
        hierarchies: [],
      }),
    }
  );
  assert.equal(result.audit_id, 'spike-2');
  assert.equal(result.jira_link_diagnostics.status, 'ok');
  assert.equal(result.teamwork_graph.status, 'ok');
  assert.equal(result.blocking_checks.length, 1);
});

test('getReleaseDependencies: graph/Jira failures fail soft, bundle view still returns', async () => {
  const result = await getReleaseDependencies(
    { auditId: 'spike-1' },
    {
      ...deps,
      fetchReleaseIssues: async () => ({ issues: [], error: 'Jira search failed: HTTP 403' }),
      fetchGraphHierarchy: async () => {
        throw new Error('graph unavailable');
      },
    }
  );
  assert.equal(result.audit_id, 'spike-1');
  assert.equal(result.jira_link_diagnostics.status, 'error');
  assert.equal(result.teamwork_graph.status, 'error');
  assert.equal(result.release_issues.length, 2);
});

test('getReleaseDependencies: unknown audit/version returns UNKNOWN with discovery hint', async () => {
  const byVersion = await getReleaseDependencies({ fixVersion: 'Nope v9' }, deps);
  assert.equal(byVersion.verdict, 'UNKNOWN');
  assert.match(byVersion.reason, /list_release_audits/);

  const byId = await getReleaseDependencies({ auditId: 'missing' }, deps);
  assert.equal(byId.verdict, 'UNKNOWN');
});
