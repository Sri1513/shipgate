// ShipGate — In-Ledger Demo Seeder, Commit-Token Waiver & Live Ablation (SHIP-27).
//
// Why this module exists:
// 1. 1-Click Judge Sandbox (`seedDemoScenario`): runs the real Stage 2 rule
//    engine + Stage 4 Forensic Verifier over canonical demo bundles and stores
//    the audit, [E#] evidence items (with full raw_excerpt + SHA-256), and
//    gate_results directly in Forge SQL. Zero new OAuth scopes, $0 LLM cost,
//    and zero mutation of a judge's clean Jira/Confluence site.
// 2. Commit-Time Waiver Recording (`recordWaiverWithCommitToken`): implements
//    single-use `commit_token` authorization bound to `bundle_sha256` before
//    recording a human-signed, time-boxed waiver in Forge SQL.
// 3. Live Evidence Ablation (`runLiveAblationOnAudit`): strips a selected [E#]
//    item from an existing Forge SQL audit in memory and re-runs Stage 4
//    verification so judges can watch READY flip to UNKNOWN/BLOCKED live.

import { randomBytes } from 'node:crypto';
import * as defaultDal from '../storage/dal.js';
import { runRules } from '../rules/ruleEngine.js';
import {
  CANONICAL_CHECK_IDS,
  applyActiveWaivers,
  computeCombinedVerdict,
  verifyLlmClaims,
} from '../verifier/forensicVerifier.js';
import { ablateEvidenceBundle } from '../verifier/ablation.js';
import { LLM_CHECK_IDS } from '../llm/prompts.js';
import {
  buildBlockedDemoBundle,
  buildCleanDemoBundle,
} from './demoBundles.js';

function toMySqlTimestamp(date) {
  return date.toISOString().slice(0, 19).replace('T', ' ');
}

function parseJsonArray(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function extractStoredQuote(reason) {
  const m = String(reason || '').match(/\[Quote:\s*"([^"]+)"\]/);
  return m ? m[1] : '';
}

function stripVerificationTags(reason) {
  return String(reason || '')
    .replace(/\s*\[Quote:\s*"[^"]*"\]/g, '')
    .replace(/\s*\[(?:Verified|Forensic Verifier):[^\]]+\]/g, '')
    .trim();
}

// Seed a complete, real Stage 2 + Stage 4 audit into Forge SQL for the Console.
export async function seedDemoScenario({
  scenario = 'blocked',
  dal = defaultDal,
  runRulesFn = runRules,
  verifyFn = verifyLlmClaims,
} = {}) {
  const normalizedScenario = scenario === 'clean' ? 'clean' : 'blocked';
  const bundle =
    normalizedScenario === 'clean'
      ? buildCleanDemoBundle()
      : buildBlockedDemoBundle();

  const auditId = `demo-${normalizedScenario}-${Date.now()}`;
  await dal.createAudit({
    auditId,
    fixVersion: bundle.fixVersion,
    projectKey: 'PAY',
    bundleSha256: bundle.bundleSha256,
  });
  await dal.updateAudit(auditId, { status: 'RUNNING' });

  await dal.clearEvidence(auditId);
  for (const item of bundle.items) {
    await dal.addEvidenceItem({
      auditId,
      evidenceId: item.evidenceId,
      kind: item.kind,
      sourceAri: item.sourceAri,
      summary: item.summary,
      rawExcerpt: item.rawExcerpt,
      sha256: item.sha256,
    });
  }

  // Run real deterministic Stage 2 rules + real Stage 4 Forensic Verifier.
  const { results: stage2Results } = runRulesFn(bundle.items, {
    fixVersion: bundle.fixVersion,
    waivers: [],
  });
  const { verifiedChecks } = verifyFn(
    bundle.rawLlmChecks,
    bundle.items,
    stage2Results
  );

  const allResults = [...stage2Results, ...verifiedChecks];
  const verdict = computeCombinedVerdict(allResults);

  await dal.clearGateResults(auditId);
  for (const r of allResults) {
    await dal.addGateResult({ auditId, ...r });
  }
  await dal.updateAudit(auditId, {
    status: 'COMPLETE',
    bundle_sha256: bundle.bundleSha256,
    verdict,
  });

  const evidence = await dal.listEvidence(auditId);
  evidence.sort((a, b) => Number(a.evidence_id.slice(1)) - Number(b.evidence_id.slice(1)));
  const checks = await dal.listGateResults(auditId);
  const waivers = await dal.listWaivers(auditId);

  return {
    audit_id: auditId,
    scenario: normalizedScenario,
    fix_version: bundle.fixVersion,
    status: 'COMPLETE',
    verdict,
    bundle_sha256: bundle.bundleSha256,
    evidence_count: evidence.length,
    evidence,
    checks,
    waivers,
  };
}

// Mint and immediately consume a single-use commit_token bound to the audit's
// `bundle_sha256` before writing a human-signed time-boxed waiver to Forge SQL.
export async function recordWaiverWithCommitToken({
  auditId,
  checkId,
  approverAccountId,
  compensatingControl,
  expiresAt,
  expectedBundleSha256 = null,
  dal = defaultDal,
  now = new Date(),
} = {}) {
  if (!auditId || !String(auditId).trim()) {
    throw new Error('auditId is required to record a waiver.');
  }
  const normalizedCheckId = String(checkId || '').trim();
  if (!normalizedCheckId || !CANONICAL_CHECK_IDS.includes(normalizedCheckId)) {
    throw new Error(
      `Invalid checkId "${normalizedCheckId}". Must be one of: ${CANONICAL_CHECK_IDS.join(', ')}.`
    );
  }
  const controlText = String(compensatingControl || '').trim();
  if (controlText.length < 8) {
    throw new Error('Compensating control must be at least 8 characters.');
  }
  const expiryDate = new Date(expiresAt);
  if (Number.isNaN(expiryDate.getTime()) || expiryDate <= now) {
    throw new Error('Waiver expiry must be a valid future date.');
  }

  const audit = await dal.getAudit(auditId);
  if (!audit) {
    throw new Error(`Audit ${auditId} not found.`);
  }
  if (!audit.bundle_sha256) {
    throw new Error(`Audit ${auditId} has no committed bundle_sha256 yet.`);
  }

  const targetBundleSha = expectedBundleSha256 || audit.bundle_sha256;
  const approver = String(approverAccountId || 'human-release-owner').trim();

  // Step 1: Mint a single-use commit_token bound strictly to `audit.bundle_sha256`.
  const token = `ct-${randomBytes(16).toString('hex')}`;
  const tokenExpiry = toMySqlTimestamp(new Date(now.getTime() + 5 * 60 * 1000));
  await dal.createCommitToken({
    token,
    auditId,
    bundleSha256: audit.bundle_sha256,
    action: 'LOG_WAIVER',
    expiresAt: tokenExpiry,
    createdBy: approver,
  });

  // Step 2: Consume & verify commit_token against the caller's expected bundle hash.
  // Fails closed if the evidence bundle drifted between view and human click.
  const consumed = await dal.consumeCommitToken(token, targetBundleSha);
  if (!consumed?.ok) {
    throw new Error(
      `Commit-time authorization rejected: ${consumed?.reason || 'unknown reason'}`
    );
  }

  // Step 3: Write the time-boxed waiver row into Forge SQL.
  const waiverId = `W-${Date.now()}-${randomBytes(2).toString('hex')}`;
  const waiver = await dal.createWaiver({
    waiverId,
    auditId,
    checkId: normalizedCheckId,
    approverAccountId: approver,
    compensatingControl: controlText,
    expiresAt: toMySqlTimestamp(expiryDate),
  });

  // Step 4: Apply ACTIVE, unexpired waivers immediately to this audit's stored
  // gate_results and recompute audits.verdict so the Console and checkReleaseGate
  // reflect CONDITIONAL right away (subsequent re-audits also honor this waiver).
  let updatedVerdict = audit.verdict || 'UNKNOWN';
  if (dal.listGateResults && dal.listWaivers && dal.updateGateResult && dal.updateAudit) {
    const storedChecks = await dal.listGateResults(auditId);
    const allWaivers = await dal.listWaivers(auditId);
    const applied = applyActiveWaivers(storedChecks, allWaivers, now);
    for (let i = 0; i < applied.length; i += 1) {
      const before = storedChecks[i];
      const after = applied[i];
      if (before && (before.verdict !== after.verdict || before.reason !== after.reason)) {
        await dal.updateGateResult(auditId, after.check_id || after.checkId, {
          verdict: after.verdict,
          reason: after.reason,
        });
      }
    }
    updatedVerdict = computeCombinedVerdict(applied);
    if (updatedVerdict !== audit.verdict) {
      await dal.updateAudit(auditId, { verdict: updatedVerdict });
    }
  }

  return {
    ok: true,
    waiver,
    updatedVerdict,
    bundleSha256: audit.bundle_sha256,
    commitTokenPreview: `${token.slice(0, 10)}…`,
  };
}

// Run live Stage 4 evidence ablation on any stored Forge SQL audit by stripping
// one or more [E#] evidence items in memory and re-running forensic verification.
export async function runLiveAblationOnAudit({
  auditId,
  targetEvidenceIds = [],
  dal = defaultDal,
} = {}) {
  if (!auditId) {
    throw new Error('auditId is required for evidence ablation.');
  }
  const targets = (Array.isArray(targetEvidenceIds) ? targetEvidenceIds : [targetEvidenceIds])
    .map((id) => String(id || '').trim().toUpperCase())
    .filter(Boolean);
  if (targets.length === 0) {
    throw new Error('At least one evidenceId (e.g. E4) is required for ablation.');
  }

  const audit = await dal.getAudit(auditId);
  if (!audit) {
    throw new Error(`Audit ${auditId} not found.`);
  }

  const storedItems = await dal.listEvidence(auditId);
  const storedChecks = await dal.listGateResults(auditId);

  const stage2Checks = storedChecks
    .filter((c) => !LLM_CHECK_IDS.includes(c.check_id))
    .map((c) => ({
      checkId: c.check_id,
      verdict: c.verdict,
      reason: c.reason,
      evidenceIds: parseJsonArray(c.evidence_ids),
      ownerAccountId: c.owner_account_id || null,
    }));

  const storedLChecks = storedChecks
    .filter((c) => LLM_CHECK_IDS.includes(c.check_id))
    .map((c) => ({
      checkId: c.check_id,
      verdict: c.verdict,
      reason: stripVerificationTags(c.reason),
      evidenceIds: parseJsonArray(c.evidence_ids),
      verbatimQuote: extractStoredQuote(c.reason),
      ownerAccountId: c.owner_account_id || null,
    }));

  const ablated = ablateEvidenceBundle(storedItems, targets);
  const ablatedStage4 = verifyLlmClaims(storedLChecks, ablated.items, stage2Checks);

  // Also check if any Stage 2 check directly cited an ablated [E#] item.
  const targetSet = new Set(targets);
  const ablatedStage2 = stage2Checks.map((c) => {
    const citedRemoved = c.evidenceIds.some((id) => targetSet.has(id));
    if (citedRemoved && c.verdict === 'READY') {
      return { ...c, verdict: 'UNKNOWN', reason: `${c.reason} [Ablated evidence removed]` };
    }
    return c;
  });

  const baselineVerdict = audit.verdict || computeCombinedVerdict([...stage2Checks, ...storedLChecks]);
  const ablatedVerdict = computeCombinedVerdict([
    ...ablatedStage2,
    ...ablatedStage4.verifiedChecks,
  ]);

  const affectedChecks = ablatedStage4.verifiedChecks
    .map((after) => {
      const before = storedLChecks.find((c) => c.checkId === after.checkId);
      const beforeVerdict = before?.verdict || 'UNKNOWN';
      const citedRemoved = (before?.evidenceIds || []).some((id) => targetSet.has(id));
      if (beforeVerdict !== after.verdict || citedRemoved) {
        return {
          checkId: after.checkId,
          beforeVerdict,
          afterVerdict: after.verdict,
          verificationTrace: after.verificationTrace,
          reason: after.reason,
        };
      }
      return null;
    })
    .filter(Boolean);

  return {
    auditId,
    removedEvidenceIds: targets,
    removedCount: ablated.removedCount,
    baselineVerdict,
    ablatedVerdict,
    flippedFromReady:
      baselineVerdict === 'READY' &&
      (ablatedVerdict === 'BLOCKED' || ablatedVerdict === 'UNKNOWN'),
    baselineBundleSha256: audit.bundle_sha256,
    ablatedBundleSha256: ablated.bundleSha256,
    affectedChecks,
  };
}
