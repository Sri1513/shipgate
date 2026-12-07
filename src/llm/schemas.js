// ShipGate — Stage 3 @forge/llm response extraction & JSON schema normalization (SHIP-21).
//
// Why this file exists:
// Models do not always follow instructions cleanly — responses can arrive wrapped
// in ```json fences, contain leading commentary, use snake_case vs camelCase, or
// return ContentPart[] arrays depending on the provider wrapper in @forge/llm.
// This module parses every response defensively, never throws on bad JSON, and
// fails closed to UNKNOWN whenever a check is missing or malformed.

import { LLM_CHECK_IDS } from './prompts.js';

const ALLOWED_VERDICTS = new Set(['READY', 'BLOCKED', 'UNKNOWN']);
const EVIDENCE_ID_RE = /^E\d+$/;

// Extract text from Content string or ContentPart[] (`[{ type: 'text', text: '...' }]`).
function readMessageContent(content) {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === 'string') return part;
        if (part && typeof part.text === 'string') return part.text;
        return '';
      })
      .join('');
  }
  return '';
}

// Normalize all possible @forge/llm chat() response shapes into a plain string.
// Verified @forge/llm 1.1.0 returns `{ choices: [{ message: { content } }], usage }`,
// and we also guard against string, `choice`, top-level `content`, or `text`.
export function extractTextFromLlmResponse(response) {
  if (!response) return '';
  if (typeof response === 'string') return response;

  if (Array.isArray(response.choices) && response.choices[0]?.message) {
    const text = readMessageContent(response.choices[0].message.content);
    if (text) return text;
  }

  if (response.choice?.message) {
    const text = readMessageContent(response.choice.message.content);
    if (text) return text;
  }

  if (response.content !== undefined) {
    const text = readMessageContent(response.content);
    if (text) return text;
  }

  if (typeof response.text === 'string') return response.text;

  return '';
}

// Strip optional markdown ```json fences and surrounding prose, then JSON.parse safely.
// Returns null if no valid JSON object can be parsed (fail-closed — never throws).
export function parseJsonObject(rawText) {
  if (typeof rawText !== 'string') return null;
  let cleaned = rawText.trim();
  if (!cleaned) return null;

  // Strip ```json ... ``` or ``` ... ``` markdown fences if the model included them.
  const fenceMatch = cleaned.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (fenceMatch && fenceMatch[1]) {
    cleaned = fenceMatch[1].trim();
  }

  // Isolate the outermost JSON object boundaries if extra prose surrounded it.
  const firstBrace = cleaned.indexOf('{');
  const lastBrace = cleaned.lastIndexOf('}');
  if (firstBrace === -1 || lastBrace === -1 || lastBrace < firstBrace) {
    return null;
  }

  const candidate = cleaned.slice(firstBrace, lastBrace + 1);
  try {
    const parsed = JSON.parse(candidate);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

// Build a deterministic fail-closed set of UNKNOWN checks when the LLM
// call fails, returns malformed JSON, or hits the budget circuit-breaker.
export function buildFailClosedChecks(
  reason = 'LLM output missing or malformed for this check — failing closed to UNKNOWN.'
) {
  return LLM_CHECK_IDS.map((checkId) => ({
    checkId,
    verdict: 'UNKNOWN',
    reason,
    evidenceIds: [],
    verbatimQuote: '',
  }));
}

// Validate and normalize the 3 semantic checks returned by Tier-2 synthesis.
// Guarantees exact checkIds (`LLM_CHECK_IDS`), valid verdict values, valid `E#`
// evidence IDs, string reasons/quotes, and fills any missing check as UNKNOWN.
export function normalizeLlmChecks(parsed) {
  const byId = new Map();
  const rawList = Array.isArray(parsed?.checks) ? parsed.checks : [];

  for (const raw of rawList) {
    if (!raw || typeof raw !== 'object') continue;
    const checkId = String(raw.checkId || raw.check_id || '').trim();
    if (!LLM_CHECK_IDS.includes(checkId)) continue;
    if (byId.has(checkId)) continue; // keep first occurrence if model duplicated a check

    const upperVerdict = String(raw.verdict || '').trim().toUpperCase();
    const verdict = ALLOWED_VERDICTS.has(upperVerdict) ? upperVerdict : 'UNKNOWN';

    const rawIds = Array.isArray(raw.evidenceIds)
      ? raw.evidenceIds
      : Array.isArray(raw.evidence_ids)
        ? raw.evidence_ids
        : [];
    const evidenceIds = [
      ...new Set(
        rawIds
          .map((id) => String(id || '').trim().toUpperCase())
          .filter((id) => EVIDENCE_ID_RE.test(id))
      ),
    ];

    const reason =
      typeof raw.reason === 'string' && raw.reason.trim()
        ? raw.reason.trim()
        : 'No reason provided by model — check requires review.';

    const verbatimQuote =
      typeof raw.verbatimQuote === 'string'
        ? raw.verbatimQuote
        : typeof raw.verbatim_quote === 'string'
          ? raw.verbatim_quote
          : '';

    byId.set(checkId, {
      checkId,
      verdict,
      reason,
      evidenceIds,
      verbatimQuote,
    });
  }

  return LLM_CHECK_IDS.map((checkId) => {
    if (byId.has(checkId)) return byId.get(checkId);
    return {
      checkId,
      verdict: 'UNKNOWN',
      reason: 'LLM output missing or malformed for this check — failing closed to UNKNOWN.',
      evidenceIds: [],
      verbatimQuote: '',
    };
  });
}
