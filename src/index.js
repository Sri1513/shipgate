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

// --- Async consumer (test 9) + Forge SQL round-trip (test 7) ---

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

export const consoleResolver = resolver.getDefinitions();
