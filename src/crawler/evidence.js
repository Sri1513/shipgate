// ShipGate — evidence chunking + hashing (SHIP-18, Stage 1).
// Pure functions: the only import is node:crypto for SHA-256.
// - Jira issue -> one ISSUE item + one COMMENT item per comment.
// - Confluence page -> one PAGE_SECTION item per heading section
//   (or a single PAGE item when the page has no headings).
// - Every item gets a sequential [E#] label in crawl order and a
//   SHA-256 over its canonical content. The bundle hash is the SHA-256
//   over the sorted list of item hashes, so an unchanged release
//   re-crawls to the same bundle (cache-first check for Stage 3).
// - What Forge SQL stores per item (migration v002): the 500-char
//   `summary` label AND the full normalized chunk text as
//   `raw_excerpt` (TEXT, capped at 6000 chars). The excerpt is what
//   Stage 2 rules, the Stage 4 quote check, the Forensic Trace drawer
//   and inspect_evidence_item read — a quote past char 500 of a long
//   section must still be checkable. The hash commits to the content;
//   the verifier re-reads the source (by source_ari) to detect drift.
import { createHash } from 'node:crypto';

export function sha256Hex(text) {
  return createHash('sha256').update(text, 'utf8').digest('hex');
}

// Stable JSON: object keys sorted recursively, so the same content
// always hashes the same way regardless of field order.
export function canonical(value) {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (value && typeof value === 'object') {
    const keys = Object.keys(value).sort();
    return `{${keys.map((k) => `${JSON.stringify(k)}:${canonical(value[k])}`).join(',')}}`;
  }
  return JSON.stringify(value);
}

export function hashItem(item) {
  return sha256Hex(canonical(item));
}

// ADF (Jira description / comment bodies) -> plain text. Walks the
// doc tree and joins text nodes; structure contributes spaces.
export function adfToText(node) {
  if (!node) return '';
  if (typeof node === 'string') return node;
  if (Array.isArray(node)) return node.map(adfToText).join('');
  if (node.type === 'text') return node.text || '';
  if (node.content) return node.content.map(adfToText).join(' ');
  return '';
}

// Collapse whitespace and cap length (evidence_items.summary is
// VARCHAR(512); keep labels well under it).
export function truncate(text, max = 500) {
  const t = (text || '').replace(/\s+/g, ' ').trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

// Full normalized chunk text for storage (evidence_items.raw_excerpt,
// TEXT). Same whitespace collapse as truncate, generous cap so a
// rollback script or "TBD" sitting deep in a long section survives.
export function excerpt(text, max = 6000) {
  const t = (text || '').replace(/\s+/g, ' ').trim();
  return t.length > max ? t.slice(0, max) : t;
}

// Decode the HTML entities Confluence storage format leaves behind.
// htmlToText must decode BEFORE the text reaches any consumer: if the
// stored text says "&amp;" and the LLM quotes "&", Stage 4's
// exact-substring check fails for no good reason. Only the entities
// Confluence actually emits are listed — nothing is guessed.
const ENTITIES = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
  '&#39;': "'",
  '&nbsp;': ' ',
  '&ndash;': '–',
  '&mdash;': '—',
  '&hellip;': '…',
  '&lsquo;': '‘',
  '&rsquo;': '’',
  '&ldquo;': '“',
  '&rdquo;': '”',
  // Arrows — Confluence emits these in checklists and flow text
  // (missed in the first pass Nov 30: "&rarr;" survived in stored
  // excerpts E15/E24/E28 and would have failed Stage 4's exact
  // substring check against an LLM quote using "→").
  '&rarr;': '→',
  '&larr;': '←',
  '&uarr;': '↑',
  '&darr;': '↓',
  '&harr;': '↔',
  // Common symbols Confluence emits.
  '&copy;': '©',
  '&reg;': '®',
  '&trade;': '™',
  '&bull;': '•',
  '&middot;': '·',
  '&sect;': '§',
  '&deg;': '°',
  '&plusmn;': '±',
  '&times;': '×',
  '&divide;': '÷',
  '&ne;': '≠',
  '&le;': '≤',
  '&ge;': '≥',
  '&infin;': '∞',
  '&check;': '✓',
};

export function decodeEntities(text) {
  return (text || '').replace(/&[a-z]+;|&#\d+;/gi, (m) => ENTITIES[m] ?? ENTITIES[m.toLowerCase()] ?? m);
}

// Split Confluence storage-format HTML into heading sections.
// Returns [{ heading, html }]; a page with no headings is one
// section with heading null.
export function splitPageByHeading(storageHtml) {
  const html = storageHtml || '';
  const headingRe = /<h[1-6][^>]*>(.*?)<\/h[1-6]>/gi;
  const headings = [...html.matchAll(headingRe)];
  if (headings.length === 0) return [{ heading: null, html }];
  const sections = [];
  for (let i = 0; i < headings.length; i++) {
    const start = headings[i].index + headings[i][0].length;
    const end = i + 1 < headings.length ? headings[i + 1].index : html.length;
    sections.push({
      heading: headings[i][1].replace(/<[^>]+>/g, '').trim() || null,
      html: html.slice(start, end),
    });
  }
  return sections;
}

// Strip tags for summary text, then decode entities (see above).
export function htmlToText(html) {
  const stripped = (html || '').replace(/<[^>]+>/g, ' ');
  return decodeEntities(stripped).replace(/\s+/g, ' ').trim();
}
