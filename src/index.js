// ShipGate — Phase 1 spike stubs (Task 2)
// Every handler is a stub so the spike can verify the PLATFORM
// (deploy, install, Rovo, @forge/llm, Forge SQL, async consumer,
// drift trigger) before the real pipeline lands in Sprint 2.
// Language: JavaScript — the rovo-agent template scaffolded JS,
// and its own guide says vanilla JS. TypeScript is a later call.
import { Queue } from '@forge/events';
import { chat } from '@forge/llm';
import Resolver from '@forge/resolver';
import { sql } from '@forge/sql';
import api from '@forge/api';
import { runMigrations } from './storage/migrations.js';

const AUDIT_QUEUE_KEY = 'audit-orchestrator';

// --- Rovo actions (shared with rovo:mcp later) ---

export async function checkReleaseGate(payload) {
  console.log('check-release-gate stub', JSON.stringify(payload));
  return {
    verdict: 'UNKNOWN',
    reason: 'Spike stub — evidence ledger not built yet.',
    fixVersion: payload?.fixVersion || null,
    blockers: [],
  };
}

export async function startReleaseAudit(payload) {
  const auditId = `spike-${Date.now()}`;
  const queue = new Queue({ key: AUDIT_QUEUE_KEY });
  const { jobId } = await queue.push({
    body: { auditId, fixVersion: payload?.fixVersion || null },
  });
  console.log(`start-release-audit stub: queued ${auditId} as job ${jobId}`);
  return { audit_id: auditId, status: 'QUEUED', jobId };
}

export async function getAuditReport(payload) {
  return {
    audit_id: payload?.auditId || null,
    status: 'UNKNOWN',
    verdict: 'UNKNOWN',
    reason: 'Spike stub — no audit has run yet.',
  };
}

export async function llmSmokeTest() {
  // Spike test 6: Haiku structured reply inside an action, <55s.
  const response = await chat({
    model: 'claude-haiku-5-5',
    messages: [
      { role: 'user', content: 'Reply with exactly this JSON and nothing else: {"ok": true}' },
    ],
  });
  return { model: 'claude-haiku-5-5', response };
}
// --- Teamwork Graph smoke test (test 8) ---
// Curated queries (no registration needed). Two relationships, same user:
// assigned (expected 0 — no SHIP issue has an assignee) and reported
// (expected 25 rows, first page of 38). Raw Cypher at request time is
// refused for new apps; a persisted customQuery (saved Cypher + queryKey)
// is Sprint 3 (SHIP-26). Operation names are required by the API
// (company_operation format). Backend-only: the same query from a Custom UI
// frontend returns null team nodes with a teamsV2 403, while the backend
// resolver returns real nodes (community-verified).
export async function graphSmokeTest(payload) {
  const userId =
    payload?.userId || 'ari:cloud:identity::user/712020:3e7a2199-d63e-40de-9183-966e02af9931';
  const fields = `edges {
      node {
        ... on JiraWorkItem {
          id
          key
          summary
          status {
            name
          }
        }
      }
    }
    pageInfo {
      hasNextPage
      endCursor
    }`;
  const assignedQuery = `query shipgate_assignedWork($userId: ID!) {
    atlassianUserAssignedJiraWorkItems(userId: $userId, first: 25) {
      ${fields}
    }
  }`;
  const reportedQuery = `query shipgate_reportedWork($userId: ID!) {
    atlassianUserReportedJiraWorkItems(userId: $userId, first: 25) {
      ${fields}
    }
  }`;
  const [assignedRes, reportedRes] = await Promise.all([
    api.asUser().requestTeamworkGraph(assignedQuery, { userId }, 'shipgate_assignedWork'),
    api.asUser().requestTeamworkGraph(reportedQuery, { userId }, 'shipgate_reportedWork'),
  ]);
  const assigned = await assignedRes.json();
  const reported = await reportedRes.json();
  console.log('graph-smoke-test assigned', JSON.stringify(assigned).slice(0, 1000));
  console.log('graph-smoke-test reported', JSON.stringify(reported).slice(0, 1000));
  return {
    query: 'atlassianUserAssignedJiraWorkItems + atlassianUserReportedJiraWorkItems',
    userId,
    assigned,
    reported,
  };
}

export async function auditOrchestrator(event) {
  console.log('audit-orchestrator stub received', JSON.stringify(event));
  const body = event?.body || {};
  await sql.executeDDL(
    'CREATE TABLE IF NOT EXISTS spike_check (id VARCHAR(64), note VARCHAR(256))'
  );
  await sql.executeRaw(
    `INSERT INTO spike_check (id, note) VALUES ('${body.auditId || 'unknown'}', 'spike round-trip')`
  );
  const result = await sql.executeRaw('SELECT * FROM spike_check');
  console.log('spike_check rows:', JSON.stringify(result.rows));
  return { ok: true, auditId: body.auditId || null, rows: result.rows };
}

// --- Drift trigger (test 10) ---

export async function driftRecheck(event) {
  console.log('drift-recheck stub — issue updated', JSON.stringify(event));
  return { ok: true };
}

// --- Nightly waiver expiry (scheduled trigger) ---

export async function expireWaivers() {
  console.log('expire-waivers stub — nightly job ran');
  return { ok: true };
}

// --- Console resolver (jira:projectPage) ---

const resolver = new Resolver();
resolver.define('getText', () => ({
  text: 'ShipGate Console — spike placeholder. The real console lands in Sprint 3 (SHIP-27).',
}));

resolver.define('checkGate', (req) => checkReleaseGate(req.payload));
resolver.define('startAudit', (req) => startReleaseAudit(req.payload));
resolver.define('getReport', (req) => getAuditReport(req.payload));
resolver.define('llmSmokeTest', () => llmSmokeTest());
resolver.define('graphSmokeTest', (req) => graphSmokeTest(req.payload));
resolver.define('runMigrations', () => runMigrations());
export const consoleResolver = resolver.getDefinitions();
