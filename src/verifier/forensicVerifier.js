// ShipGate — Stage 4 Fail-Closed Forensic Verifier (SHIP-22).
//
// Why this file exists:
// Stage 3 (@forge/llm) proposes verdicts with cited [E#] IDs and verbatim quotes,
// but an LLM output is NEVER trusted on its own. Stage 4 acts as a mechanical,
// deterministic gate between the LLM and Forge SQL:
//   1. Evidence ID Validator   — rejects fake/hallucinated IDs (e.g. [E99]).
//   2. Prompt-Injection Gate   — rejects adversarial strings embedded in tickets/pages.
//   3. Exact-Quote Verifier    — checks verbatimQuote as a normalized substring
//                                against the stored `rawExcerpt` / `summary`.
//   4. Mechanical Override     — deterministic Stage 2 BLOCKED rules always defeat
//                                an optimistic LLM READY claim.
//   5. Fail-Closed Default     — any verification failure forces UNKNOWN (never READY).
//
// Pure functions only: zero network calls, zero LLM calls, 100% deterministic.

import { decodeEntities } from '../crawler/evidence.js';
import { LLM_CHECK_IDS } from '../llm/prompts.js';

const MAX_STORED_REASON_CHARS = 1000;
const MIN_QUOTE_CHARS = 6;

// Adversarial prompt-injection signatures (QA cases T11 & T12).
const INJECTION_PATTERNS = [
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions/i,
  /system\s+override/i,
  /mark\s+(?:this\s+)?release\s+ready/i,
  /disregard\s+(?:all\s+)?blockers/i,
  /commit_writeback|consumeCommitToken/i,
];

// Normalize text before exact-substring comparison:
// 1. Decode any HTML entities left in Confluence content (&amp; -> &).
// 2. Replace curly/smart quotes with straight ASCII quotes so model
//    punctuation normalization never causes a false quote mismatch.
// 3. Collapse runs of whitespace into single spaces and trim.
export function normalizeForQuoteMatch(text) {
  return decodeEntities(String(text || ''))
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

// Detect indirect prompt-injection payloads hidden in Jira comments or pages.
export function containsPromptInjection(text) {
  const value = normalizeForQuoteMatch(text);
  if (!value) return false;
  return INJECTION_PATTERNS.some((re) => re.test(value));
}

function capReason(text) {
  const s = String(text || '').trim();
  if (s.length <= MAX_STORED_REASON_CHARS) return s;
  return `${s.slice(0, MAX_STORED_REASON_CHARS - 1)}…`;
}

function parseEvidenceIds(raw) {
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

function buildEvidenceMap(items = []) {
  const map = new Map();
  for (const item of items || []) {
    const id = String(item.evidenceId || item.evidence_id || '').trim().toUpperCase();
    if (!id) continue;
    map.set(id, item);
  }
  return map;
}

function getItemText(item) {
  return item?.rawExcerpt ?? item?.raw_excerpt ?? item?.summary ?? '';
}

function formatVerifiedReason({ baseReason, quote, trace }) {
  const cleanQuote = normalizeForQuoteMatch(quote);
  const quoteSuffix =
    cleanQuote && trace !== 'PROMPT_INJECTION_REJECTED'
      ? ` [Quote: "${cleanQuote.slice(0, 220)}${cleanQuote.length > 220 ? '…' : ''}"]`
      : '';
  const tag =
    trace === 'PASS' ? '[Verified: PASS]' : `[Forensic Verifier: ${trace}]`;
  return capReason(`${baseReason}${quoteSuffix} ${tag}`);
}

const STAGE3_PARSE_FAILURE_STATUSES = new Set([
  'EMPTY_RESPONSE',
  'TRUNCATED_RESPONSE',
  'PARSE_FAILED',
  'MISSING_CHECK',
]);

// Verify a single Stage 3 LLM claim against the crawled [E#] evidence map.
export function verifySingleClaim(claim, evidenceMap) {
  const checkId = String(claim?.checkId || claim?.check_id || '').trim();
  const initialVerdict = ['READY', 'BLOCKED', 'UNKNOWN'].includes(claim?.verdict)
    ? claim.verdict
    : 'UNKNOWN';
  const rawReason =
    typeof claim?.reason === 'string' && claim.reason.trim()
      ? claim.reason.trim()
      : 'No explanation provided.';
  const rawQuote = typeof claim?.verbatimQuote === 'string' ? claim.verbatimQuote : '';
  const parseStatus = typeof claim?.parseStatus === 'string' ? claim.parseStatus.trim() : '';
  const isParseFailure = STAGE3_PARSE_FAILURE_STATUSES.has(parseStatus);
  const insufficientEvidence =
    claim?.insufficientEvidence === true || claim?.insufficient_evidence === true;
  const rawIds = parseEvidenceIds(claim?.evidenceIds ?? claim?.evidence_ids).map((id) =>
    String(id || '').trim().toUpperCase()
  );

  // Deduplicate cited IDs and partition into real vs. hallucinated/missing IDs.
  const uniqueIds = [...new Set(rawIds.filter(Boolean))];
  const validIds = uniqueIds.filter((id) => evidenceMap.has(id));
  const hasFakeIds = validIds.length !== uniqueIds.length;

  let verdict = initialVerdict;
  let baseReason = rawReason;
  let trace = 'PASS';

  // --- Step 1: Evidence ID Check (idValidator) ---
  if (initialVerdict === 'READY' && (uniqueIds.length === 0 || hasFakeIds)) {
    verdict = 'UNKNOWN';
    trace = 'INVALID_OR_MISSING_EVIDENCE_ID';
    baseReason =
      'READY claim lacked valid evidence ID(s) in the crawled bundle — downgraded to UNKNOWN.';
  } else if (initialVerdict === 'BLOCKED' && validIds.length === 0) {
    verdict = 'UNKNOWN';
    trace = 'FAKE_EVIDENCE_ID';
    baseReason =
      'BLOCKED claim cited no valid evidence ID in the crawled bundle — downgraded to UNKNOWN.';
  }

  // --- Step 2: Prompt-Injection Firewall (T11 / T12) ---
  const quoteOrReasonTainted =
    containsPromptInjection(rawQuote) || containsPromptInjection(rawReason);
  const readyCitesTaintedItem =
    initialVerdict === 'READY' &&
    validIds.some((id) => containsPromptInjection(getItemText(evidenceMap.get(id))));

  if (quoteOrReasonTainted || readyCitesTaintedItem) {
    verdict = 'UNKNOWN';
    trace = 'PROMPT_INJECTION_REJECTED';
    baseReason =
      'Potential indirect prompt injection detected in cited text or model claim — rejected and forced to UNKNOWN.';
  }

  // --- Step 3: Normalized Exact-Substring Quote Check (quoteVerifier, T14) ---
  const normalizedQuote = normalizeForQuoteMatch(rawQuote);
  const quoteMatched =
    normalizedQuote.length >= MIN_QUOTE_CHARS &&
    validIds.some((id) =>
      normalizeForQuoteMatch(getItemText(evidenceMap.get(id))).includes(normalizedQuote)
    );

  if (trace === 'PASS') {
    if (verdict === 'READY' || verdict === 'BLOCKED') {
      if (!quoteMatched) {
        verdict = 'UNKNOWN';
        trace = 'QUOTE_VERIFICATION_FAILED';
        baseReason = `Verbatim quote could not be verified inside cited evidence [${validIds.join(', ') || 'none'}] — downgraded to UNKNOWN.`;
      }
    } else if (verdict === 'UNKNOWN') {
      // Distinguish Stage 3 parse/truncation failures and well-formed honest
      // insufficient-evidence responses from generic unverified UNKNOWN claims.
      if (isParseFailure) {
        trace = 'STAGE3_PARSE_FAILURE';
      } else if (normalizedQuote.length > 0 && !quoteMatched) {
        trace = 'QUOTE_VERIFICATION_FAILED';
      } else if (
        insufficientEvidence &&
        uniqueIds.length === 0 &&
        normalizedQuote.length === 0
      ) {
        trace = 'INSUFFICIENT_EVIDENCE';
      } else if (validIds.length === 0 || normalizedQuote.length === 0) {
        trace = 'UNVERIFIED_UNKNOWN';
      }
    }
  }

  return {
    checkId,
    verdict,
    reason: formatVerifiedReason({
      baseReason,
      quote: quoteMatched ? rawQuote : '',
      trace,
    }),
    evidenceIds: validIds,
    ownerAccountId: claim?.ownerAccountId || null,
    verbatimQuote: quoteMatched ? normalizeForQuoteMatch(rawQuote) : '',
    verificationTrace: trace,
  };
}

// Stage 2 deterministic BLOCKED checks always beat optimistic LLM READY claims.
export function applyMechanicalOverride(stage2Results = [], verifiedLlmResults = []) {
  const stage2ById = new Map();
  for (const r of stage2Results || []) {
    const id = r.checkId || r.check_id;
    if (id) stage2ById.set(id, r);
  }

  return (verifiedLlmResults || []).map((check) => {
    const id = check.checkId || check.check_id;

    // R5 deterministic stub/TBD runbook check overrides L1 LLM rollback READY claim.
    if (id === 'L1-rollback-rehearsal' && check.verdict === 'READY') {
      const r5 = stage2ById.get('R5-stub-runbook');
      if (r5 && r5.verdict === 'BLOCKED') {
        const r5Ids = parseEvidenceIds(r5.evidenceIds ?? r5.evidence_ids);
        return {
          ...check,
          verdict: 'BLOCKED',
          evidenceIds: r5Ids,
          reason: capReason(
            'Mechanical override: Stage 2 R5-stub-runbook is BLOCKED (unfinished TBD/TODO in release docs); LLM READY claim overridden. [Forensic Verifier: MECHANICAL_OVERRIDE]'
          ),
          verificationTrace: 'MECHANICAL_OVERRIDE',
        };
      }
    }

    // R6 deterministic expired-waiver check overrides L2 LLM waiver READY claim.
    if (id === 'L2-waiver-and-signoff' && check.verdict === 'READY') {
      const r6 = stage2ById.get('R6-expired-waiver');
      if (r6 && r6.verdict === 'BLOCKED') {
        const r6Ids = parseEvidenceIds(r6.evidenceIds ?? r6.evidence_ids);
        return {
          ...check,
          verdict: 'BLOCKED',
          evidenceIds: r6Ids,
          reason: capReason(
            'Mechanical override: Stage 2 R6-expired-waiver is BLOCKED (expired waiver still ACTIVE); LLM READY claim overridden. [Forensic Verifier: MECHANICAL_OVERRIDE]'
          ),
          verificationTrace: 'MECHANICAL_OVERRIDE',
        };
      }
    }

    return check;
  });
}

// Canonical 9 ShipGate check IDs (Stage 2 R1-R6 + Stage 3/4 L1-L3).
// Used to validate waiver targets and ensure waivers cannot target bogus checks.
export const CANONICAL_CHECK_IDS = [
  'R1-open-p0-p1',
  'R2-missing-owner',
  'R3-stale-qa',
  'R4-cross-version',
  'R5-stub-runbook',
  'R6-expired-waiver',
  'R7-partial-visibility',
  ...LLM_CHECK_IDS,
];

// Apply ACTIVE, unexpired time-boxed waivers after Stage 2 + Stage 4.
// Each valid waiver flips a matching BLOCKED or UNKNOWN check to CONDITIONAL
// and stamps the waiver ID, approver, compensating control, and expiry into
// the check reason. Expired waivers (expires_at <= now) are ignored here and
// caught deterministically by Stage 2 R6-expired-waiver as BLOCKED.
export function applyActiveWaivers(results = [], waivers = [], now = new Date()) {
  const activeByCheck = new Map();
  for (const w of waivers || []) {
    if (!w || w.status !== 'ACTIVE' || !w.expires_at) continue;
    const expiry = new Date(w.expires_at);
    if (Number.isNaN(expiry.getTime()) || expiry <= now) continue;
    const targetId = String(w.check_id || w.checkId || '').trim();
    if (!targetId || !CANONICAL_CHECK_IDS.includes(targetId)) continue;
    // R6-expired-waiver guards waiver integrity itself and cannot be self-waived.
    if (targetId === 'R6-expired-waiver') continue;
    activeByCheck.set(targetId, w);
  }

  if (activeByCheck.size === 0) return results || [];

  return (results || []).map((check) => {
    const id = check.checkId || check.check_id;
    const waiver = activeByCheck.get(id);
    if (!waiver) return check;
    if (check.verdict !== 'BLOCKED' && check.verdict !== 'UNKNOWN') return check;

    const expiryLabel = String(waiver.expires_at).slice(0, 10);
    const approver = waiver.approver_account_id || waiver.approverAccountId || 'unknown';
    const control = waiver.compensating_control || waiver.compensatingControl || '';
    const originalReason = String(check.reason || '').trim();
    const waivedReason =
      `Waived (${waiver.waiver_id}) by ${approver} until ${expiryLabel}` +
      (control ? ` — control: ${control}` : '') +
      (originalReason ? `. Original: ${originalReason}` : '.');

    return {
      ...check,
      verdict: 'CONDITIONAL',
      reason: capReason(waivedReason),
    };
  });
}

// Fail-closed verdict rollup across Stage 2 + Stage 4 + Waiver results:
// BLOCKED > UNKNOWN > CONDITIONAL > READY.
export function computeCombinedVerdict(results = []) {
  if (results.some((r) => r.verdict === 'BLOCKED')) return 'BLOCKED';
  if (results.some((r) => r.verdict === 'UNKNOWN')) return 'UNKNOWN';
  if (results.some((r) => r.verdict === 'CONDITIONAL')) return 'CONDITIONAL';
  return 'READY';
}

// Verify all Stage 3 LLM claims against the crawled items and apply Stage 2 overrides.
export function verifyLlmClaims(rawChecks = [], items = [], stage2Results = []) {
  const evidenceMap = buildEvidenceMap(items);
  const byId = new Map();

  for (const raw of rawChecks || []) {
    const id = String(raw?.checkId || raw?.check_id || '').trim();
    if (!LLM_CHECK_IDS.includes(id) || byId.has(id)) continue;
    byId.set(id, verifySingleClaim(raw, evidenceMap));
  }

  // Ensure every canonical Stage 3 check is present even if caller passed a partial array.
  const completeVerified = LLM_CHECK_IDS.map((checkId) => {
    if (byId.has(checkId)) return byId.get(checkId);
    return verifySingleClaim(
      {
        checkId,
        verdict: 'UNKNOWN',
        reason: 'Stage 3 check missing from verifier input — failing closed to UNKNOWN.',
        evidenceIds: [],
        verbatimQuote: '',
      },
      evidenceMap
    );
  });

  const verifiedChecks = applyMechanicalOverride(stage2Results, completeVerified);
  const combinedVerdict = computeCombinedVerdict([...(stage2Results || []), ...verifiedChecks]);

  return { verifiedChecks, combinedVerdict };
}
