// ShipGate — Stage 4 Evidence Ablation helper (SHIP-23 / T13).
//
// Why this file exists:
// How do we prove mechanically that ShipGate's READY verdict truly depends
// on real supporting evidence (and is not rubber-stamping releases)?
// Evidence ablation strips a cited [E#] item (for example, the rehearsed DB
// rollback section) from the in-memory evidence bundle and re-runs Stage 2
// and Stage 4 with the exact same LLM claims. If the baseline was READY,
// removing the supporting evidence MUST flip the verdict to BLOCKED or UNKNOWN.
//
// Pure functions only: zero network calls, zero Forge runtime dependencies.

import { canonical, sha256Hex } from '../crawler/evidence.js';
import { runRules } from '../rules/ruleEngine.js';
import { verifyLlmClaims } from './forensicVerifier.js';

function computeBundleSha256(items = []) {
  const hashes = (items || [])
    .map((it) => it?.sha256)
    .filter(Boolean)
    .sort();
  return sha256Hex(canonical(hashes));
}

// Return a new in-memory bundle with `targetEvidenceIds` removed, along with
// the recomputed SHA-256 bundle hash over the remaining items.
export function ablateEvidenceBundle(items = [], targetEvidenceIds = []) {
  const targetSet = new Set(
    (targetEvidenceIds || []).map((id) => String(id || '').trim().toUpperCase()).filter(Boolean)
  );
  const remaining = (items || []).filter((it) => {
    const id = String(it?.evidenceId || it?.evidence_id || '').trim().toUpperCase();
    return !targetSet.has(id);
  });
  return {
    items: remaining,
    removedCount: (items || []).length - remaining.length,
    bundleSha256: computeBundleSha256(remaining),
  };
}

// Run Stage 2 deterministic rules + Stage 4 forensic verifier on both the
// baseline bundle and the ablated bundle, proving READY flips fail-closed.
export function runAblationCheck({
  items = [],
  ablateEvidenceIds = [],
  fixVersion,
  waivers = [],
  rawLlmChecks = [],
} = {}) {
  const baselineStage2 = runRules(items, { fixVersion, waivers });
  const baselineStage4 = verifyLlmClaims(rawLlmChecks, items, baselineStage2.results);
  const baselineChecks = [...baselineStage2.results, ...baselineStage4.verifiedChecks];
  const baselineVerdict = baselineStage4.combinedVerdict;

  const ablated = ablateEvidenceBundle(items, ablateEvidenceIds);
  const ablatedStage2 = runRules(ablated.items, { fixVersion, waivers });
  const ablatedStage4 = verifyLlmClaims(rawLlmChecks, ablated.items, ablatedStage2.results);
  const ablatedChecks = [...ablatedStage2.results, ...ablatedStage4.verifiedChecks];
  const ablatedVerdict = ablatedStage4.combinedVerdict;

  return {
    baselineVerdict,
    ablatedVerdict,
    flippedFromReady:
      baselineVerdict === 'READY' &&
      (ablatedVerdict === 'BLOCKED' || ablatedVerdict === 'UNKNOWN'),
    baselineChecks,
    ablatedChecks,
    baselineBundleSha256: computeBundleSha256(items),
    ablatedBundleSha256: ablated.bundleSha256,
    removedCount: ablated.removedCount,
  };
}
