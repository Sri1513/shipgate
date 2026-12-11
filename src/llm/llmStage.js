// ShipGate — Stage 3 @forge/llm orchestrator & cost circuit-breaker (SHIP-21).
//
// How Stage 3 works inside Forge:
// 1. Cache-first check on `bundle_sha256`: if a prior COMPLETE audit already
//    analyzed the exact same evidence hashes, we reuse its verified L1-L3 rows
//    at $0 LLM cost and 0 API calls.
// 2. Empty-bundle guard: if 0 evidence items were crawled, we skip the LLM and
//    return UNKNOWN across all semantic checks.
// 3. Tier-1 extraction (claude-haiku-5-5) + Tier-2 synthesis (claude-sonnet-5-5):
//    capped strictly at MAX_LLM_CALLS_PER_AUDIT (2 calls per audit).
// 4. Zero retry on billing/network/schema errors: any exception from @forge/llm
//    is caught and converted to fail-closed UNKNOWN checks so Forge Async Events
//    never retries a failing audit into a runaway billing loop.

// Zero top-level @forge/llm import here: @forge/llm reads __getRuntime() at
// module evaluation time and throws "Forge runtime not found" in plain Node.
// Production callers (src/index.js) pass `chatFn: chat`, and if omitted we
// dynamically import @forge/llm inside the try/catch circuit-breaker.
import { getLatestAuditByBundle, listGateResults } from '../storage/dal.js';
import {
  HAIKU_MODEL,
  LLM_CHECK_IDS,
  buildHaikuExtractionPrompt,
  buildSonnetSynthesisPrompt,
} from './prompts.js';
import {
  buildFailClosedChecks,
  extractLlmResponseMeta,
  extractTextFromLlmResponse,
  normalizeLlmChecks,
  parseJsonObject,
  parseJsonSynthesis,
} from './schemas.js';

// Hard per-audit LLM call cap (Cost Circuit-Breaker #2).
export const MAX_LLM_CALLS_PER_AUDIT = 2;

function isUnsupportedModelError(err) {
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    msg.includes('unsupported model') ||
    msg.includes('invalid model') ||
    msg.includes('model not found') ||
    msg.includes('unknown model')
  );
}

function isTruncatedFinishReason(finishReason) {
  const normalized = String(finishReason || '').toLowerCase();
  return normalized === 'length' || normalized === 'max_tokens';
}

function safeLogPreview(text, maxChars = 300) {
  const singleLine = String(text || '').replace(/\s+/g, ' ').trim();
  if (singleLine.length <= maxChars) return singleLine;
  return `${singleLine.slice(0, maxChars)}…`;
}

// Convert a stored Forge SQL `gate_results` row back into a normalized check object.
function rowToCachedCheck(row) {
  let evidenceIds = [];
  try {
    const parsedIds = JSON.parse(row.evidence_ids || '[]');
    if (Array.isArray(parsedIds)) evidenceIds = parsedIds;
  } catch {
    evidenceIds = [];
  }
  return {
    checkId: row.check_id,
    verdict: row.verdict || 'UNKNOWN',
    reason: row.reason || 'Cached check result.',
    evidenceIds,
    ownerAccountId: row.owner_account_id || null,
    fromCache: true,
  };
}

// Run Stage 3 semantic analysis for an in-flight audit.
// Accepting `chatFn` and `dal` with production defaults allows unit tests in
// SHIP-23/SHIP-40 to inject deterministic stubs without mocking ESM imports.
export async function runLlmStage({
  auditId,
  fixVersion,
  bundleSha256,
  items = [],
  stage2Results = [],
  chatFn = null,
  dal = { getLatestAuditByBundle, listGateResults },
} = {}) {
  // --- Circuit-Breaker 1: Cache-First on bundle_sha256 ($0 repeat audits) ---
  if (bundleSha256 && dal?.getLatestAuditByBundle && dal?.listGateResults) {
    try {
      const cachedAudit = await dal.getLatestAuditByBundle(bundleSha256, auditId);
      if (cachedAudit && cachedAudit.audit_id) {
        const storedRows = await dal.listGateResults(cachedAudit.audit_id);
        const byId = new Map();
        for (const row of storedRows || []) {
          if (LLM_CHECK_IDS.includes(row.check_id)) {
            byId.set(row.check_id, rowToCachedCheck(row));
          }
        }
        // Only treat as a cache hit when all 3 canonical Stage 3 checks exist.
        if (LLM_CHECK_IDS.every((id) => byId.has(id))) {
          const cachedChecks = LLM_CHECK_IDS.map((id) => byId.get(id));
          console.log(
            `Stage 3 cache HIT for bundle ${bundleSha256} (reusing ${cachedAudit.audit_id}, $0 LLM cost)`
          );
          return {
            cached: true,
            sourceAuditId: cachedAudit.audit_id,
            llmCalls: 0,
            rawChecks: cachedChecks,
          };
        }
      }
    } catch (cacheErr) {
      // Cache lookup failure must never block or throw — fall through cleanly.
      console.warn('Stage 3 cache lookup skipped:', cacheErr?.message || cacheErr);
    }
  }

  // --- Circuit-Breaker 2: Empty bundle guard ---
  if (!Array.isArray(items) || items.length === 0) {
    return {
      cached: false,
      sourceAuditId: null,
      llmCalls: 0,
      rawChecks: buildFailClosedChecks('No evidence items crawled in bundle.'),
    };
  }

  let llmCalls = 0;

  try {
    const activeChatFn = chatFn || (await import('@forge/llm')).chat;

    async function guardedChat(prompt) {
      if (llmCalls >= MAX_LLM_CALLS_PER_AUDIT) {
        throw new Error(`LLM call cap (${MAX_LLM_CALLS_PER_AUDIT}) reached for audit ${auditId}`);
      }
      llmCalls += 1;
      return activeChatFn(prompt);
    }

    // --- Call 1: Tier-1 Extraction (claude-haiku-5-5) ---
    const haikuPrompt = buildHaikuExtractionPrompt({ fixVersion, items });
    const haikuResp = await guardedChat(haikuPrompt);
    const haikuMeta = extractLlmResponseMeta(haikuResp);
    const haikuText = extractTextFromLlmResponse(haikuResp);
    const haikuParsed = parseJsonObject(haikuText);
    const haikuSignals = haikuParsed || {
      signals: [],
      adversarial_injections: [],
    };
    if (!haikuParsed) {
      console.warn(
        `Stage 3 Haiku parse fallback for audit ${auditId || 'unknown'}: finish=${haikuMeta.finishReason || 'unknown'}, len=${haikuText.length}, preview=${JSON.stringify(safeLogPreview(haikuText, 200))}`
      );
    }

    // --- Call 2: Tier-2 Synthesis (claude-sonnet-5-5) ---
    const sonnetPrompt = buildSonnetSynthesisPrompt({
      fixVersion,
      items,
      stage2Results,
      haikuSignals,
    });

    let sonnetResp;
    try {
      sonnetResp = await guardedChat(sonnetPrompt);
    } catch (sonnetErr) {
      // Only fall back to Haiku if Sonnet model ID is rejected AND call cap allows.
      if (isUnsupportedModelError(sonnetErr) && llmCalls < MAX_LLM_CALLS_PER_AUDIT) {
        console.warn(`Stage 3: ${sonnetPrompt.model} rejected, falling back to ${HAIKU_MODEL}`);
        sonnetResp = await guardedChat({ ...sonnetPrompt, model: HAIKU_MODEL });
      } else {
        throw sonnetErr;
      }
    }

    const sonnetMeta = extractLlmResponseMeta(sonnetResp);
    const sonnetText = extractTextFromLlmResponse(sonnetResp);
    const parsedSynthesis = parseJsonSynthesis(sonnetText);

    // Determine exact parse status & diagnostic reason when synthesis fails or is partial.
    let fallbackParseStatus = null;
    let fallbackReason = null;
    if (!sonnetText.trim()) {
      fallbackParseStatus = 'EMPTY_RESPONSE';
      fallbackReason = `Stage 3 Sonnet returned empty content (finish_reason=${sonnetMeta.finishReason || 'unknown'}) — failing closed to UNKNOWN.`;
    } else if (!parsedSynthesis && isTruncatedFinishReason(sonnetMeta.finishReason)) {
      fallbackParseStatus = 'TRUNCATED_RESPONSE';
      fallbackReason =
        'Stage 3 Sonnet output was truncated at max_completion_tokens before closing JSON — failing closed to UNKNOWN.';
    } else if (!parsedSynthesis) {
      fallbackParseStatus = 'PARSE_FAILED';
      fallbackReason =
        'Stage 3 Sonnet output could not be parsed as valid JSON — failing closed to UNKNOWN.';
    }

    const rawChecks = normalizeLlmChecks(parsedSynthesis, {
      fallbackParseStatus,
      fallbackReason,
    });

    const parsedCheckCount = rawChecks.filter((c) => c.parseStatus === 'OK').length;
    const overallParseStatus =
      parsedCheckCount === LLM_CHECK_IDS.length
        ? 'OK'
        : fallbackParseStatus || (parsedCheckCount > 0 ? 'PARTIAL_CHECKS' : 'MISSING_CHECK');

    if (overallParseStatus !== 'OK') {
      console.warn(
        `Stage 3 synthesis diagnostic for audit ${auditId || 'unknown'}: parseStatus=${overallParseStatus}, parsedChecks=${parsedCheckCount}/${LLM_CHECK_IDS.length}, finish=${sonnetMeta.finishReason || 'unknown'}, len=${sonnetText.length}, keys=${JSON.stringify(sonnetMeta.topLevelKeys)}, usage=${JSON.stringify(sonnetMeta.usage || {})}, preview=${JSON.stringify(safeLogPreview(sonnetText, 300))}`
      );
    }

    console.log(
      `Stage 3 COMPLETE for audit ${auditId || 'unknown'}: ${llmCalls} LLM call(s), parseStatus=${overallParseStatus}, sonnetFinish=${sonnetMeta.finishReason || 'unknown'}, verdicts=${rawChecks.map((c) => `${c.checkId}:${c.verdict}`).join(',')}`
    );

    return {
      cached: false,
      sourceAuditId: null,
      llmCalls,
      rawChecks,
      diagnostics: {
        parseStatus: overallParseStatus,
        parsedCheckCount,
        haikuFinishReason: haikuMeta.finishReason,
        sonnetFinishReason: sonnetMeta.finishReason,
        sonnetTextLength: sonnetText.length,
        haikuSignalCount: Array.isArray(haikuSignals.signals) ? haikuSignals.signals.length : 0,
      },
    };
  } catch (err) {
    // Zero auto-retry on billing, rate-limit, timeout, or schema errors:
    // swallow the exception and fail closed to UNKNOWN so the async queue
    // does not re-deliver and re-bill this audit.
    console.error(`Stage 3 circuit-breaker tripped for audit ${auditId || 'unknown'}:`, err?.message || err);
    return {
      cached: false,
      sourceAuditId: null,
      llmCalls,
      error: err?.message || String(err),
      rawChecks: buildFailClosedChecks(
        'Stage 3 LLM unavailable or circuit-breaker tripped — failing closed to UNKNOWN.'
      ),
    };
  }
}
