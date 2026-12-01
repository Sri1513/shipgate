// ShipGate — agent registry (SHIP-39, plug-and-play agent switch).
// Pure functions, no Forge imports. Every agent surface calls the same
// shared Forge actions (check-release-gate, start-release-audit,
// get-audit-report, llm-smoke-test), so switching agents never touches
// the engine — it flips one KVS setting (see agentConfig.js).
// Rovo stays 'pending' until Rovo Chat surfaces on the site; activating
// it before then is rejected. When it appears, two flips switch to it:
// rovoAvailable=true, activeAgent='rovo'. No code change, no re-deploy
// strictly needed (the rovo:agent module is already in the manifest).

export const DEFAULT_AGENT = 'mcp';

export const AGENTS = [
  {
    key: 'mcp',
    label: 'MCP client (VS Code Copilot)',
    surface: 'rovo:mcp',
    status: 'active',
    endpoint: 'https://mcp.atlassian.com/forge/20d4b033-9e39-4b73-a8ad-24aceae3d5eb',
    capabilities: ['check-release-gate', 'start-release-audit', 'get-audit-report', 'llm-smoke-test'],
    note: 'Proven Nov 28 (test 5): 4 tools discovered, gate call returned the verdict.',
  },
  {
    key: 'rovo',
    label: 'Rovo Chat (ShipGate Reviewer)',
    surface: 'rovo:agent',
    status: 'pending',
    endpoint: null,
    capabilities: ['check-release-gate', 'start-release-audit', 'get-audit-report', 'llm-smoke-test'],
    note: 'Appears when Rovo Chat surfaces on the site. Module already deployed; the switch is a config flip.',
  },
  {
    key: 'console',
    label: 'Release Readiness Console',
    surface: 'jira:projectPage',
    status: 'active',
    endpoint: null,
    capabilities: ['check-release-gate', 'start-release-audit', 'get-audit-report', 'llm-smoke-test'],
    note: 'Console buttons via the resolver.',
  },
];

export function listAgents() {
  return AGENTS.map((a) => ({ ...a }));
}

export function getAgent(key) {
  return AGENTS.find((a) => a.key === key) || null;
}

// An agent can be activated when it is listed 'active', or when it is
// Rovo and the site reports Rovo Chat available (config.rovoAvailable).
export function canActivate(key, config = {}) {
  const agent = getAgent(key);
  if (!agent) return false;
  if (agent.key === 'rovo') return config.rovoAvailable === true;
  return agent.status === 'active';
}

// The stored active agent wins when it can be activated; otherwise the
// default (mcp). A stale 'rovo' stored before Rovo surfaces falls back.
export function resolveActiveAgent(config = {}) {
  const stored = config.activeAgent;
  if (stored && canActivate(stored, config)) return stored;
  return DEFAULT_AGENT;
}
