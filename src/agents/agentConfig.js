// ShipGate — agent config (SHIP-39). The active agent + Rovo availability
// live in KVS (Forge storage), so switching agents is a setting, not a
// deploy. The registry (agentRegistry.js) decides what can be activated;
// this file only persists the choice.
import { kvs } from '@forge/kvs';
import { DEFAULT_AGENT, getAgent, canActivate, resolveActiveAgent } from './agentRegistry.js';

const CONFIG_KEY = 'agent-config';

export async function getAgentConfig() {
  const stored = (await kvs.get(CONFIG_KEY)) || {};
  const config = {
    activeAgent: stored.activeAgent || DEFAULT_AGENT,
    rovoAvailable: stored.rovoAvailable === true,
  };
  config.activeAgent = resolveActiveAgent(config);
  return config;
}

export async function setAgentConfig(patch = {}) {
  const current = await getAgentConfig();
  const next = {
    activeAgent: patch.activeAgent !== undefined ? patch.activeAgent : current.activeAgent,
    rovoAvailable: patch.rovoAvailable !== undefined ? patch.rovoAvailable === true : current.rovoAvailable,
  };
  if (!getAgent(next.activeAgent)) {
    throw new Error(`Unknown agent: ${next.activeAgent}`);
  }
  if (!canActivate(next.activeAgent, next)) {
    throw new Error(`Agent '${next.activeAgent}' cannot be activated yet (Rovo Chat has not surfaced on this site).`);
  }
  await kvs.set(CONFIG_KEY, next);
  return { ...next };
}
