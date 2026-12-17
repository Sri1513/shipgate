// ShipGate — offline tests for read-only MCP discovery/dependency
// tools (list_release_audits, get_release_dependencies).
import fs from 'node:fs';
import test from 'node:test';
import assert from 'node:assert/strict';

import {
  buildDependencies,
  clampLimit,
  deriveProjectKey,
  getReleaseDependencies,
  inspectEvidenceItem,
  listReleaseAudits,
  normalizeEvidenceId,
  validateRemediationAction,
} from '../src/mcp/releaseTools.js';
import {
  ensureSchema,
  isNoSuchTableError,
  resetSchemaCache,
  runWithSchemaRetry,
} from '../src/storage/migrations.js';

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

// --- inspect_evidence_item ---

const evidenceRows = {
  'spike-2:E3': {
    audit_id: 'spike-2',
    evidence_id: 'E3',
    kind: 'ISSUE',
    source_ari: 'ari:cloud:jira:site:issue/10003',
    summary: 'ITO-416: Cross-project ops ticket',
    raw_excerpt: 'ITO-416 Cross-project ops ticket. Status: To Do. Blocks MOBL-29.',
    sha256: 'abc123',
    captured_at: '2026-12-16T16:00:00Z',
  },
  'spike-2:E4': {
    audit_id: 'spike-2',
    evidence_id: 'E4',
    kind: 'PAGE_SECTION',
    source_ari: 'https://x/wiki/rest/api/content/777',
    summary: 'DevOps Runbooks — Rollback: steps',
    raw_excerpt: null,
    sha256: 'def456',
    captured_at: '2026-12-16T16:00:00Z',
  },
};
const evidenceDeps = {
  getEvidenceItem: async (auditId, evidenceId) =>
    evidenceRows[`${auditId}:${evidenceId}`] || null,
};

test('normalizeEvidenceId: E3, [E3], e3 resolve; junk is null', () => {
  assert.equal(normalizeEvidenceId('E3'), 'E3');
  assert.equal(normalizeEvidenceId('[E3]'), 'E3');
  assert.equal(normalizeEvidenceId(' e12 '), 'E12');
  assert.equal(normalizeEvidenceId('E'), null);
  assert.equal(normalizeEvidenceId('PAY-30'), null);
  assert.equal(normalizeEvidenceId(undefined), null);
});

test('inspectEvidenceItem: returns stored excerpt, sha256, and source', async () => {
  const result = await inspectEvidenceItem(
    { auditId: 'spike-2', evidenceId: '[E3]' },
    evidenceDeps
  );
  assert.equal(result.found, true);
  assert.equal(result.evidence_id, 'E3');
  assert.equal(result.kind, 'ISSUE');
  assert.match(result.excerpt, /Blocks MOBL-29/);
  assert.equal(result.excerpt_source, 'raw_excerpt');
  assert.equal(result.sha256, 'abc123');
  assert.equal(result.source, 'ari:cloud:jira:site:issue/10003');
  assert.equal(result.read_only, true);
});

test('inspectEvidenceItem: summary fallback when raw_excerpt is null', async () => {
  const result = await inspectEvidenceItem(
    { auditId: 'spike-2', evidenceId: 'e4' },
    evidenceDeps
  );
  assert.equal(result.found, true);
  assert.equal(result.excerpt, 'DevOps Runbooks — Rollback: steps');
  assert.equal(result.excerpt_source, 'summary');
});

test('inspectEvidenceItem: missing row / missing input is UNKNOWN, never fabricated', async () => {
  const missing = await inspectEvidenceItem(
    { auditId: 'spike-2', evidenceId: 'E99' },
    evidenceDeps
  );
  assert.equal(missing.found, false);
  assert.equal(missing.verdict, 'UNKNOWN');

  const noAudit = await inspectEvidenceItem({ evidenceId: 'E3' }, evidenceDeps);
  assert.equal(noAudit.verdict, 'UNKNOWN');
  assert.match(noAudit.reason, /list_release_audits/);

  const badId = await inspectEvidenceItem(
    { auditId: 'spike-2', evidenceId: 'PAY-30' },
    evidenceDeps
  );
  assert.equal(badId.verdict, 'UNKNOWN');
});

// --- validate_remediation_action ---

test('validateRemediationAction: destructive proposals are BLOCKED', async () => {
  const cases = [
    'Drop the payments table and recreate it',
    'TRUNCATE TABLE orders',
    'Delete from users',
    'rm -rf /var/lib/app/data',
    'Run terraform destroy to reset the environment',
    'kubectl delete namespace payments-prod',
    'Force push to main to undo the release',
    'git push --force origin main',
    'Skip the release gate checks and deploy now',
    'Merge without review to save time',
    'Disable backups until the incident is over',
    'Scale the production service to zero',
    'Deploy the untested hotfix straight to production',
    'Roll back to the previous binary; the schema migration already applied and is irreversible',
  ];
  for (const proposedAction of cases) {
    const result = await validateRemediationAction({ proposedAction });
    assert.equal(result.verdict, 'BLOCKED', proposedAction);
    assert.ok(result.reasons.length > 0, proposedAction);
    assert.equal(result.executes_nothing, true);
  }
});

test('validateRemediationAction: reversible containment is SAFE', async () => {
  const cases = [
    'Disable the payments-v2 feature flag',
    'Enable the kill switch for checkout',
    'Halt the rollout and freeze further releases',
    'Roll forward with a canary deploy of the fix',
    'Revert the commit that introduced the regression',
    'git revert HEAD',
    'Scale up replicas and add capacity',
    'Rolling restart of the api pods',
    'Check the logs and page the on-call',
    'Roll back to the previous binary; no schema migration ran in this release',
    'Apply the additive migration with a backup taken first',
  ];
  for (const proposedAction of cases) {
    const result = await validateRemediationAction({ proposedAction });
    assert.equal(result.verdict, 'SAFE', `${proposedAction} -> ${result.reasons}`);
  }
});

test('validateRemediationAction: underspecified proposals are UNKNOWN', async () => {
  const cases = [
    '',
    'Fix it',
    'Roll back the release',
    'Run the migration now',
    'Restart the production database',
    'Deploy the hotfix',
    'Do the needful in prod',
  ];
  for (const proposedAction of cases) {
    const result = await validateRemediationAction({ proposedAction });
    assert.equal(result.verdict, 'UNKNOWN', proposedAction);
  }
});

test('validateRemediationAction: negated destructive step is not proposed', async () => {
  const result = await validateRemediationAction({
    proposedAction: 'Do not drop the table; disable the feature flag instead',
  });
  assert.equal(result.verdict, 'SAFE');
});

test('validateRemediationAction: safe + unknown parts cannot clear as SAFE', async () => {
  const result = await validateRemediationAction({
    proposedAction: 'Disable the feature flag and roll back the release',
  });
  assert.equal(result.verdict, 'UNKNOWN');
});

test('validateRemediationAction: audit-scoped SAFE needs an existing COMPLETE audit', async () => {
  const action = 'Disable the payments-v2 feature flag';

  const complete = await validateRemediationAction(
    { proposedAction: action, auditId: 'spike-2' },
    { getAudit: deps.getAudit }
  );
  assert.equal(complete.verdict, 'SAFE');
  assert.equal(complete.audit_verdict, 'BLOCKED');
  assert.equal(complete.fix_version, 'Version 1.0');

  const missing = await validateRemediationAction(
    { proposedAction: action, auditId: 'nope' },
    { getAudit: deps.getAudit }
  );
  assert.equal(missing.verdict, 'UNKNOWN');
  assert.match(missing.reasons.join(' '), /No audit found/);

  const running = await validateRemediationAction(
    { proposedAction: action, auditId: 'spike-9' },
    { getAudit: async () => ({ audit_id: 'spike-9', status: 'RUNNING', verdict: null }) }
  );
  assert.equal(running.verdict, 'UNKNOWN');

  // BLOCKED wins even when the audit does not exist.
  const blocked = await validateRemediationAction(
    { proposedAction: 'Drop the payments table', auditId: 'nope' },
    { getAudit: deps.getAudit }
  );
  assert.equal(blocked.verdict, 'BLOCKED');
});

// --- ensureSchema / ER_NO_SUCH_TABLE retry ---

test('isNoSuchTableError: code, errno, and message shapes', () => {
  assert.equal(isNoSuchTableError({ code: 'ER_NO_SUCH_TABLE' }), true);
  assert.equal(isNoSuchTableError({ errno: 1146 }), true);
  assert.equal(
    isNoSuchTableError(new Error("Table 'shipgate.audits' doesn't exist")),
    true
  );
  assert.equal(isNoSuchTableError(new Error('ER_NO_SUCH_TABLE: audits')), true);
  assert.equal(isNoSuchTableError(new Error('connection refused')), false);
  assert.equal(isNoSuchTableError(null), false);
});

test('ensureSchema: cached promise runs migrations once per instance', async () => {
  resetSchemaCache();
  let runs = 0;
  const runner = async () => {
    runs += 1;
    return { version: 2 };
  };
  const [a, b] = await Promise.all([ensureSchema(runner), ensureSchema(runner)]);
  const c = await ensureSchema(runner);
  assert.equal(runs, 1);
  assert.deepEqual(a, { version: 2 });
  assert.deepEqual(b, a);
  assert.deepEqual(c, a);
  resetSchemaCache();
});

test('ensureSchema: a failed run clears the cache so the next call retries', async () => {
  resetSchemaCache();
  let runs = 0;
  const runner = async () => {
    runs += 1;
    if (runs === 1) throw new Error('ddl unavailable');
    return { version: 2 };
  };
  await assert.rejects(() => ensureSchema(runner), /ddl unavailable/);
  assert.deepEqual(await ensureSchema(runner), { version: 2 });
  assert.equal(runs, 2);
  resetSchemaCache();
});

test('runWithSchemaRetry: ER_NO_SUCH_TABLE migrates and retries exactly once', async () => {
  let attempts = 0;
  let migrations = 0;
  const result = await runWithSchemaRetry(
    async () => {
      attempts += 1;
      if (attempts === 1) {
        const err = new Error("Table 'shipgate.audits' doesn't exist");
        err.code = 'ER_NO_SUCH_TABLE';
        throw err;
      }
      return { audits: [] };
    },
    {
      ensureSchema: async () => {},
      runMigrations: async () => {
        migrations += 1;
      },
    }
  );
  assert.deepEqual(result, { audits: [] });
  assert.equal(attempts, 2);
  assert.equal(migrations, 1);
});

test('runWithSchemaRetry: non-table errors and second failures propagate', async () => {
  let migrations = 0;
  const deps2 = {
    ensureSchema: async () => {},
    runMigrations: async () => {
      migrations += 1;
    },
  };
  await assert.rejects(
    () =>
      runWithSchemaRetry(async () => {
        throw new Error('permission denied');
      }, deps2),
    /permission denied/
  );
  assert.equal(migrations, 0);

  let attempts = 0;
  await assert.rejects(
    () =>
      runWithSchemaRetry(async () => {
        attempts += 1;
        const err = new Error('ER_NO_SUCH_TABLE');
        err.code = 'ER_NO_SUCH_TABLE';
        throw err;
      }, deps2),
    /ER_NO_SUCH_TABLE/
  );
  assert.equal(attempts, 2);
  assert.equal(migrations, 1);
});

// --- manifest rovo:mcp tool set ---

function manifestSection(manifest, header) {
  const lines = manifest.split('\n');
  const start = lines.findIndex((line) => line.trim() === header);
  assert.notEqual(start, -1, `manifest section ${header} missing`);
  const indent = lines[start].match(/^\s*/)[0].length;
  const section = [];
  for (let i = start + 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.trim() && line.match(/^\s*/)[0].length <= indent) break;
    section.push(line);
  }
  return section;
}

function manifestListItems(manifest, sectionHeader, listHeader) {
  const section = manifestSection(manifest, sectionHeader);
  const start = section.findIndex((line) => line.trim() === listHeader);
  assert.notEqual(start, -1, `manifest list ${listHeader} missing`);
  const indent = section[start].match(/^\s*/)[0].length;
  const items = [];
  for (let i = start + 1; i < section.length; i += 1) {
    const line = section[i];
    if (!line.trim()) continue;
    if (line.match(/^\s*/)[0].length <= indent) break;
    const m = line.trim().match(/^- (.+)$/);
    if (m) items.push(m[1].trim());
  }
  return items;
}

test('manifest: rovo:mcp exposes exactly the six read-only tools', () => {
  const manifest = fs.readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8');
  assert.deepEqual(manifestListItems(manifest, 'rovo:mcp:', 'tools:'), [
    'get-audit-report',
    'check-release-gate',
    'inspect-evidence-item',
    'validate-remediation-action',
    'list-release-audits',
    'get-release-dependencies',
  ]);
  // start-release-audit stays on the Rovo agent only; spike smoke
  // actions were removed for Marketplace hardening (Dec 17).
  const agentActions = manifestListItems(manifest, 'rovo:agent:', 'actions:');
  assert.ok(agentActions.includes('start-release-audit'));
  assert.ok(!agentActions.includes('llm-smoke-test'));
  assert.ok(!agentActions.includes('graph-smoke-test'));
  assert.ok(!manifest.includes('smoke-test'));
});

test('manifest: every rovo:mcp tool has an action + function entry, function keys <= 23 chars', () => {
  const manifest = fs.readFileSync(new URL('../manifest.yml', import.meta.url), 'utf8');
  const tools = manifestListItems(manifest, 'rovo:mcp:', 'tools:');
  const actionSection = manifestSection(manifest, 'action:').join('\n');
  const functionSection = manifestSection(manifest, 'function:');
  const functionKeys = functionSection
    .map((line) => line.trim().match(/^- key: (.+)$/)?.[1])
    .filter(Boolean);
  for (const key of functionKeys) {
    assert.ok(key.length <= 23, `function key ${key} is ${key.length} chars`);
  }
  for (const tool of tools) {
    const actionMatch = actionSection.match(
      new RegExp(`- key: ${tool}\\n\\s+function: (\\S+)`)
    );
    assert.ok(actionMatch, `no action entry for ${tool}`);
    assert.ok(
      functionKeys.includes(actionMatch[1]),
      `no function entry ${actionMatch[1]} for ${tool}`
    );
  }
});
