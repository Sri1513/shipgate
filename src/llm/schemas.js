// ShipGate — Stage 3 @forge/llm response extraction & JSON schema normalization (SHIP-21 / SHIP-40).
//
// Why this file exists:
// Models do not always follow output formatting strictly — responses can arrive
// wrapped in ```json fences, contain leading/trailing prose with curly braces,
// quote text containing triple backticks or raw newlines, use alternate wrapper
// keys or top-level arrays, or return ContentPart[] / tool_calls depending on
// the provider wrapper in @forge/llm.
//
// This module parses every response defensively using a string-aware balanced
// JSON scanner, never throws on bad JSON, never fabricates evidence, and emits
// explicit `parseStatus` diagnostics so Stage 4 and Forge logs distinguish:
//   - a Stage 3 parse / truncation / empty-response failure (`STAGE3_PARSE_FAILURE`),
//   - an honest well-formed UNKNOWN on thin evidence (`INSUFFICIENT_EVIDENCE`),
//   - and verified citations (`PASS`).

import { LLM_CHECK_IDS } from './prompts.js';

const ALLOWED_VERDICTS = new Set(['READY', 'BLOCKED', 'UNKNOWN']);
const EVIDENCE_ID_RE = /^E\d+$/;

// Map canonical and common model-emitted aliases strictly onto the 3 canonical
// Stage 3 check IDs. Returns null for unknown/invented check IDs.
const CHECK_ID_ALIASES = new Map([
  ['l1', 'L1-rollback-rehearsal'],
  ['l1-rollback-rehearsal', 'L1-rollback-rehearsal'],
  ['l1-rollback', 'L1-rollback-rehearsal'],
  ['rollback-rehearsal', 'L1-rollback-rehearsal'],
  ['l2', 'L2-waiver-and-signoff'],
  ['l2-waiver-and-signoff', 'L2-waiver-and-signoff'],
  ['l2-waiver', 'L2-waiver-and-signoff'],
  ['waiver-and-signoff', 'L2-waiver-and-signoff'],
  ['l3', 'L3-operational-readiness'],
  ['l3-operational-readiness', 'L3-operational-readiness'],
  ['l3-operational', 'L3-operational-readiness'],
  ['operational-readiness', 'L3-operational-readiness'],
]);

function resolveCanonicalLlmCheckId(rawId) {
  const trimmed = String(rawId || '').trim();
  if (!trimmed) return null;
  if (LLM_CHECK_IDS.includes(trimmed)) return trimmed;
  const normalized = trimmed.toLowerCase().replace(/[_\s]+/g, '-');
  return CHECK_ID_ALIASES.get(normalized) || null;
}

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

// Extract serialized arguments if a provider returned structured tool_calls with empty text.
function readToolCallArguments(toolCalls) {
  if (!Array.isArray(toolCalls) || toolCalls.length === 0) return '';
  for (const tc of toolCalls) {
    const args = tc?.function?.arguments;
    if (typeof args === 'string' && args.trim()) return args;
    if (args && typeof args === 'object') {
      try {
        return JSON.stringify(args);
      } catch {
        // ignore unserializable object
      }
    }
  }
  return '';
}

// Extract diagnostic metadata (`finish_reason`, `usage`, response keys) from
// a raw @forge/llm chat() response for structured logging and truncation checks.
export function extractLlmResponseMeta(response) {
  if (!response || typeof response !== 'object') {
    return {
      finishReason: null,
      usage: null,
      hasToolCalls: false,
      topLevelKeys: [],
    };
  }
  const firstChoice = Array.isArray(response.choices) ? response.choices[0] : response.choice;
  const finishReason =
    firstChoice?.finish_reason ||
    firstChoice?.finishReason ||
    response.stop_reason ||
    response.finish_reason ||
    null;
  const hasToolCalls = Boolean(
    Array.isArray(firstChoice?.message?.tool_calls) && firstChoice.message.tool_calls.length > 0
  );
  return {
    finishReason: finishReason ? String(finishReason) : null,
    usage: response.usage || null,
    hasToolCalls,
    topLevelKeys: Object.keys(response).slice(0, 12),
  };
}

// Normalize all possible @forge/llm chat() response shapes into a plain string.
// Verified @forge/llm 1.1.0 returns `{ choices: [{ message: { content } }], usage }`,
// and we also guard against string, `choice`, `message`, `output_text`, top-level
// `content`, `text`, or `tool_calls`.
export function extractTextFromLlmResponse(response) {
  if (!response) return '';
  if (typeof response === 'string') return response;

  if (Array.isArray(response.choices) && response.choices[0]) {
    const first = response.choices[0];
    if (first.message) {
      const text = readMessageContent(first.message.content);
      if (text) return text;
      const toolArgs = readToolCallArguments(first.message.tool_calls);
      if (toolArgs) return toolArgs;
    }
    if (typeof first.text === 'string' && first.text) return first.text;
  }

  if (response.choice?.message) {
    const text = readMessageContent(response.choice.message.content);
    if (text) return text;
    const toolArgs = readToolCallArguments(response.choice.message.tool_calls);
    if (toolArgs) return toolArgs;
  }

  if (response.message) {
    const text = readMessageContent(response.message.content);
    if (text) return text;
  }

  if (response.content !== undefined) {
    const text = readMessageContent(response.content);
    if (text) return text;
  }

  if (typeof response.output_text === 'string' && response.output_text) {
    return response.output_text;
  }

  if (typeof response.text === 'string') return response.text;

  return '';
}

// Conservative syntax-only JSON repair for two common LLM serialization slips:
//   1. Raw unescaped newline/tab control characters inside double-quoted strings
//      (common when copying multi-line verbatim quotes from Confluence/Jira).
//   2. Trailing commas immediately before `}` or `]` outside string literals.
// Never invents keys or alters semantic values.
function repairLlmJsonSyntax(text) {
  let out = '';
  let inString = false;
  let escaped = false;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
      } else if (ch === '\\') {
        out += ch;
        escaped = true;
      } else if (ch === '"') {
        out += ch;
        inString = false;
      } else if (ch === '\n') {
        out += '\\n';
      } else if (ch === '\r') {
        out += '\\r';
      } else if (ch === '\t') {
        out += '\\t';
      } else {
        out += ch;
      }
      continue;
    }

    if (ch === '"') {
      inString = true;
      out += ch;
      continue;
    }

    // Drop a trailing comma outside strings when the next non-whitespace token closes a container.
    if (ch === ',') {
      let j = i + 1;
      while (j < text.length && /\s/.test(text[j])) j += 1;
      if (text[j] === '}' || text[j] === ']') {
        continue;
      }
    }

    out += ch;
  }

  return out;
}

// Walk text with a string-aware balanced-delimiter scanner to extract every
// top-level `{ ... }` (and optionally `[ ... ]`) candidate. Unlike naive
// `indexOf('{')..lastIndexOf('}')` or non-greedy ``` fences, this handles:
//   - prose before/after JSON containing `{...}`
//   - triple backticks inside quoted `verbatimQuote` values
//   - multiple JSON blocks in one reply
function extractBalancedJsonCandidates(text, { includeArrays = false } = {}) {
  const candidates = [];
  let inString = false;
  let escaped = false;
  const stack = [];
  let startIdx = -1;

  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];

    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }

    if (ch === '"') {
      if (stack.length > 0) inString = true;
      continue;
    }

    if (ch === '{' || (ch === '[' && (includeArrays || stack.length > 0))) {
      if (stack.length === 0) startIdx = i;
      stack.push(ch === '{' ? '}' : ']');
    } else if ((ch === '}' || ch === ']') && stack.length > 0) {
      const expected = stack[stack.length - 1];
      if (ch === expected) {
        stack.pop();
        if (stack.length === 0 && startIdx !== -1) {
          candidates.push(text.slice(startIdx, i + 1));
          startIdx = -1;
        }
      } else {
        // Mismatched delimiter — reset scan cleanly to look for a valid block later.
        stack.length = 0;
        startIdx = -1;
      }
    }
  }

  return candidates;
}

function tryParseJsonCandidate(candidate, { allowArray = false } = {}) {
  if (typeof candidate !== 'string') return null;
  const trimmed = candidate.trim();
  if (!trimmed) return null;

  const attempts = [trimmed, repairLlmJsonSyntax(trimmed)];
  for (const attempt of attempts) {
    try {
      const parsed = JSON.parse(attempt);
      if (parsed && typeof parsed === 'object') {
        if (Array.isArray(parsed) && !allowArray) continue;
        return parsed;
      }
    } catch {
      // try next candidate/repair
    }
  }
  return null;
}

// Score parsed JSON candidates so we pick the real Stage 3 payload (`checks`,
// `signals`, canonical check IDs, or check array) over incidental JSON fragments
// mentioned in surrounding prose.
function scoreParsedPayload(parsed) {
  if (!parsed || typeof parsed !== 'object') return -1;
  if (Array.isArray(parsed)) {
    const hasCheckLike = parsed.some(
      (el) => el && typeof el === 'object' && Boolean(resolveCanonicalLlmCheckId(el.checkId || el.check_id || el.id || el.check))
    );
    return hasCheckLike ? 90 : 10;
  }
  if (Array.isArray(parsed.checks)) return 100;
  if (Array.isArray(parsed.signals)) return 95;
  if (
    Array.isArray(parsed.results) ||
    Array.isArray(parsed.gate_checks) ||
    Array.isArray(parsed.gateChecks) ||
    Array.isArray(parsed.assessments) ||
    Array.isArray(parsed.evaluations)
  ) {
    return 85;
  }
  if (Object.keys(parsed).some((k) => Boolean(resolveCanonicalLlmCheckId(k)))) {
    return 80;
  }
  for (const nestedKey of ['data', 'output', 'synthesis', 'result']) {
    if (parsed[nestedKey] && typeof parsed[nestedKey] === 'object') {
      const nestedScore = scoreParsedPayload(parsed[nestedKey]);
      if (nestedScore >= 80) return nestedScore - 5;
    }
  }
  return Object.keys(parsed).length;
}

function collectCandidateStrings(cleaned, { includeArrays = false } = {}) {
  const seen = new Set();
  const list = [];
  const add = (s) => {
    const t = typeof s === 'string' ? s.trim() : '';
    if (t && !seen.has(t)) {
      seen.add(t);
      list.push(t);
    }
  };

  // 1. Raw trimmed text (fastest path for pure JSON replies).
  add(cleaned);

  // 2. Greedy anchored outer markdown fence strip (`^```json ... ```$`).
  //    Safe even when a `verbatimQuote` inside the JSON contains triple backticks.
  const outerFence = cleaned.match(/^```(?:json)?\s*([\s\S]*)\s*```$/i);
  if (outerFence && outerFence[1]) {
    add(outerFence[1]);
  }

  // 3. String-aware balanced `{...}` (and `[...]` if allowed) blocks across full text.
  for (const cand of extractBalancedJsonCandidates(cleaned, { includeArrays })) {
    add(cand);
  }
  if (outerFence && outerFence[1]) {
    for (const cand of extractBalancedJsonCandidates(outerFence[1], { includeArrays })) {
      add(cand);
    }
  }

  // 4. Individual fenced blocks (handles replies with a prose snippet fence before JSON).
  for (const match of cleaned.matchAll(/```(?:json)?\s*([\s\S]*?)```/gi)) {
    if (match[1]) add(match[1]);
  }

  return list;
}

// Parse a plain JSON object from raw LLM text (fail-closed — returns null if none).
export function parseJsonObject(rawText) {
  if (typeof rawText !== 'string') return null;
  const cleaned = rawText.trim();
  if (!cleaned) return null;

  const candidates = collectCandidateStrings(cleaned, { includeArrays: false });
  let best = null;
  let bestScore = -1;

  for (const cand of candidates) {
    const parsed = tryParseJsonCandidate(cand, { allowArray: false });
    if (!parsed) continue;
    const score = scoreParsedPayload(parsed);
    if (score > bestScore) {
      best = parsed;
      bestScore = score;
      if (bestScore >= 95) break;
    }
  }

  return best;
}

// Parse Stage 3 Tier-2 synthesis JSON, accepting both plain JSON objects AND
// top-level JSON arrays of check objects (normalized to `{ checks: [...] }`).
export function parseJsonSynthesis(rawText) {
  if (typeof rawText !== 'string') return null;
  const cleaned = rawText.trim();
  if (!cleaned) return null;

  const candidates = collectCandidateStrings(cleaned, { includeArrays: true });
  let best = null;
  let bestScore = -1;

  for (const cand of candidates) {
    const parsed = tryParseJsonCandidate(cand, { allowArray: true });
    if (!parsed) continue;
    const score = scoreParsedPayload(parsed);
    if (score > bestScore) {
      best = parsed;
      bestScore = score;
      if (bestScore >= 100) break;
    }
  }

  if (!best) return null;
  return Array.isArray(best) ? { checks: best } : best;
}

// Build a deterministic fail-closed set of UNKNOWN checks when the LLM
// call fails, returns malformed JSON, or hits the budget circuit-breaker.
export function buildFailClosedChecks(
  reason = 'LLM output missing or malformed for this check — failing closed to UNKNOWN.',
  { parseStatus = null } = {}
) {
  return LLM_CHECK_IDS.map((checkId) => ({
    checkId,
    verdict: 'UNKNOWN',
    reason,
    evidenceIds: [],
    verbatimQuote: '',
    insufficientEvidence: false,
    ...(parseStatus ? { parseStatus } : {}),
  }));
}

// Extract raw check records from canonical `{ checks: [...] }` as well as
// common alternate shapes (top-level array, `{ results }`, `{ gate_checks }`,
// `{ data: { checks } }`, or keyed map `{ "L1-rollback-rehearsal": { ... } }`).
function extractRawCheckList(parsed) {
  if (!parsed || typeof parsed !== 'object') return [];
  if (Array.isArray(parsed)) return parsed;

  const arrayKeys = ['checks', 'results', 'gate_checks', 'gateChecks', 'assessments', 'evaluations'];
  for (const key of arrayKeys) {
    if (Array.isArray(parsed[key])) return parsed[key];
  }

  // Keyed object shape: `{ "L1-rollback-rehearsal": { verdict, reason, ... }, ... }`
  const keyed = [];
  for (const [key, val] of Object.entries(parsed)) {
    const canonicalId = resolveCanonicalLlmCheckId(key);
    if (canonicalId && val && typeof val === 'object' && !Array.isArray(val)) {
      keyed.push({ checkId: canonicalId, ...val });
    }
  }
  if (keyed.length > 0) return keyed;

  // One-level nested wrapper: `{ data: { checks: [...] } }`, `{ output: ... }`
  for (const nestedKey of ['data', 'output', 'synthesis', 'result']) {
    if (parsed[nestedKey] && typeof parsed[nestedKey] === 'object') {
      const inner = extractRawCheckList(parsed[nestedKey]);
      if (inner.length > 0) return inner;
    }
  }

  return [];
}

function normalizeEvidenceIdList(raw) {
  const candidate =
    raw.evidenceIds ??
    raw.evidence_ids ??
    raw.citedIds ??
    raw.cited_ids ??
    raw.evidence;
  const arr = Array.isArray(candidate)
    ? candidate
    : typeof candidate === 'string' && candidate.trim()
      ? [candidate]
      : [];

  return [
    ...new Set(
      arr
        .map((id) =>
          String(id || '')
            .trim()
            .replace(/^\[+|\]+$/g, '')
            .trim()
            .toUpperCase()
        )
        .filter((id) => EVIDENCE_ID_RE.test(id))
    ),
  ];
}

function normalizeVerbatimQuote(raw) {
  const candidate = raw.verbatimQuote ?? raw.verbatim_quote ?? raw.quote;
  if (typeof candidate === 'string') return candidate;
  if (Array.isArray(candidate)) {
    const first = candidate.find((q) => typeof q === 'string' && q.trim());
    return first || '';
  }
  return '';
}

// Validate and normalize the 3 semantic checks returned by Tier-2 synthesis.
// Guarantees exact checkIds (`LLM_CHECK_IDS`), valid verdict values, valid `E#`
// evidence IDs, string reasons/quotes, explicit `insufficientEvidence` flag,
// and fills any missing check as UNKNOWN with an explicit `parseStatus`.
export function normalizeLlmChecks(
  parsed,
  {
    fallbackReason = null,
    fallbackParseStatus = null,
  } = {}
) {
  const byId = new Map();
  const rawList = extractRawCheckList(parsed);

  for (const raw of rawList) {
    if (!raw || typeof raw !== 'object') continue;
    const checkId = resolveCanonicalLlmCheckId(
      raw.checkId || raw.check_id || raw.id || raw.check || raw.name
    );
    if (!checkId || byId.has(checkId)) continue; // keep first occurrence if duplicated

    const upperVerdict = String(raw.verdict || raw.status || '').trim().toUpperCase();
    const verdict = ALLOWED_VERDICTS.has(upperVerdict) ? upperVerdict : 'UNKNOWN';

    const evidenceIds = normalizeEvidenceIdList(raw);
    const verbatimQuote = normalizeVerbatimQuote(raw);
    const insufficientEvidence =
      raw.insufficientEvidence === true || raw.insufficient_evidence === true;

    const reason =
      typeof raw.reason === 'string' && raw.reason.trim()
        ? raw.reason.trim()
        : typeof raw.explanation === 'string' && raw.explanation.trim()
          ? raw.explanation.trim()
          : 'No reason provided by model — check requires review.';

    byId.set(checkId, {
      checkId,
      verdict,
      reason,
      evidenceIds,
      verbatimQuote,
      insufficientEvidence,
      parseStatus: 'OK',
    });
  }

  const missingStatus =
    fallbackParseStatus || (parsed ? 'MISSING_CHECK' : 'PARSE_FAILED');
  const missingReason =
    fallbackReason ||
    (parsed
      ? 'Stage 3 synthesis omitted this check — failing closed to UNKNOWN.'
      : 'LLM output missing or malformed for this check — failing closed to UNKNOWN.');

  return LLM_CHECK_IDS.map((checkId) => {
    if (byId.has(checkId)) return byId.get(checkId);
    return {
      checkId,
      verdict: 'UNKNOWN',
      reason: missingReason,
      evidenceIds: [],
      verbatimQuote: '',
      insufficientEvidence: false,
      parseStatus: missingStatus,
    };
  });
}
