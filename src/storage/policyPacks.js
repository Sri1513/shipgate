// ShipGate — Compliance Policy Packs stored in Forge KVS (SHIP-27).
//
// Why this module exists:
// Different teams ship under different compliance standards. Policy packs
// let a release owner view ShipGate's deterministic R1–R6 + verified L1–L3
// checks through their team's governance lens (Standard Cloud Service,
// FinTech / PCI-DSS Regulated Gate, or GenAI / LLM Feature Release).
//
// Storage choice:
// Per final-plan.md & RFC-002, lightweight app settings and policy packs live
// in Forge KVS (`@forge/kvs`), while audit ledgers live in Forge SQL.
// `@forge/kvs` is safe to import in Node (unlike `@forge/llm`), and we also
// accept an optional `store` parameter so offline unit tests can pass an
// in-memory Map-backed mock without touching Forge storage.

import { kvs } from '@forge/kvs';

const POLICY_PACK_KEY = 'active-policy-pack';

export const DEFAULT_POLICY_PACK_ID = 'standard-cloud';

export const POLICY_PACKS = [
  {
    id: 'standard-cloud',
    name: 'Standard Cloud Service',
    badge: 'Software Teams',
    description:
      'Baseline engineering release gate: zero open P0/P1 blockers, current post-commit QA, rehearsed rollback, and formal sign-offs.',
    requiredControls: [
      'R1–R6 deterministic checks green or formally waived',
      'Rehearsed rollback plan for every schema/DB migration (L1)',
      'No informal Slack/chat waivers (L2)',
      'Feature flags and canary checks backed by Done tickets (L3)',
    ],
  },
  {
    id: 'fintech-pci',
    name: 'FinTech / PCI-DSS & SOX Gate',
    badge: 'Regulated Finance',
    description:
      'Strict change-management evidence trail for payment APIs and financial ledgers: tamper-evident SHA-256 bundle hash, immutable rollback proofs, and named security waiver approvers.',
    requiredControls: [
      'Cryptographic SHA-256 evidence bundle archived per release',
      'Zero TBD/TODO sections in RFC rollback & migration steps (L1)',
      'Pen-test & security exceptions require named approver + expiry (L2)',
      'Cross-version billing/ledger dependencies resolved prior to deploy (R4)',
    ],
  },
  {
    id: 'genai-llm',
    name: 'GenAI / LLM Feature Release',
    badge: 'AI Safety',
    description:
      'Grey-literature release checklist for AI features (Patel et al., IEEE Software 2025): prompt-injection resilience, eval freshness after latest commit, and documented kill-switches.',
    requiredControls: [
      'Eval / QA verification dated strictly after last prompt or code commit (R3)',
      'Adversarial / prompt-injection comments isolated by Stage 4 verifier',
      'Canary rollout & feature-flag kill-switch tracked to a Done ops ticket (L3)',
      'Time-boxed human waivers with compensating monitoring controls (R6)',
    ],
  },
];

export function listPolicyPacks() {
  return POLICY_PACKS.map((pack) => ({
    ...pack,
    requiredControls: [...pack.requiredControls],
  }));
}

export function getPolicyPackById(id) {
  return POLICY_PACKS.find((p) => p.id === id) || null;
}

// Read the active policy pack from Forge KVS, falling back cleanly to the default.
export async function getActivePolicyPack(store = kvs) {
  try {
    const stored = await store.get(POLICY_PACK_KEY);
    const id = stored?.activePackId || DEFAULT_POLICY_PACK_ID;
    const pack = getPolicyPackById(id) || getPolicyPackById(DEFAULT_POLICY_PACK_ID);
    return {
      activePackId: pack.id,
      pack,
      updatedAt: stored?.updatedAt || null,
    };
  } catch (err) {
    console.warn('getActivePolicyPack fallback to default:', err?.message || err);
    const pack = getPolicyPackById(DEFAULT_POLICY_PACK_ID);
    return { activePackId: pack.id, pack, updatedAt: null };
  }
}

// Persist a newly chosen policy pack ID in Forge KVS.
export async function setActivePolicyPack(packId, store = kvs) {
  const pack = getPolicyPackById(packId);
  if (!pack) {
    throw new Error(`Unknown policy pack: ${packId}`);
  }
  const payload = {
    activePackId: pack.id,
    updatedAt: new Date().toISOString(),
  };
  await store.set(POLICY_PACK_KEY, payload);
  return {
    activePackId: pack.id,
    pack,
    updatedAt: payload.updatedAt,
  };
}
