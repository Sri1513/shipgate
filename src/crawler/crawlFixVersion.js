// ShipGate — bounded async crawler, Stage 1 (SHIP-18).
// Gathers the evidence for one Fix Version: Jira issues (depth <=2
// via issue links) + Confluence pages, all reads via api.asApp().
// asApp, not asUser: the consumer runs with no user context, and
// asUser() fails there with 401 AUTH_TYPE_UNAVAILABLE (proven live
// Nov 28). The app's own scopes govern what it can read.
// Caps are hard stops: <=150 work items, <=25 Confluence pages.
// Writes nothing itself — the caller (auditOrchestrator) persists the
// items through the DAL and stamps the bundle hash on the audit.
//
// Discovery:
// - Jira: JQL `project = <key> AND fixVersion = "<version>"`, paged.
//   Level 1 = issues carrying the version; level 2 = issues linked
//   from level 1 (outward + inward links). Links of level-2 issues
//   are NOT followed.
// - Confluence: CQL `type=page AND space=<spaceKey>` (defaults to the
//   project key — SHIP project and SHIP space share the key), PLUS
//   pages explicitly linked from level-1 issues via Jira remotelinks
//   (fetched by page id, merged after the space results, deduped).
//   When the space search returns ZERO pages (space key != project
//   key, e.g. MOBL project vs MD "Mobile Development" space — proven
//   live Dec 16), fall back to a CQL text search over the Fix
//   Version, project key and Jira project name, so doc checks judge
//   real pages instead of failing UNKNOWN by absence. Fallback use
//   is logged and surfaced in the Partial Visibility Notice.
//
// Stage 1 patch (Nov 30, Gemini review — verified against the code):
// - Jira fields expanded for Stage 2 (SHIP-19): assignee, priority,
//   labels, components, fixVersions, updated. They ride in the item
//   `content` (hashed) for the in-consumer rule engine; the stored
//   `rawExcerpt` carries the full normalized text (cap 6000 chars).
// - `rawExcerpt` on every item: the full chunk text Stage 2 rules,
//   the Stage 4 quote check, the Forensic Trace drawer and
//   inspect_evidence_item read. The 500-char summary stays a label.
// - HTML entities are decoded in htmlToText (evidence.js), so a quote
//   the LLM writes with "&" matches stored text (no "&amp;" mismatch).
// - QA timestamps (qa_verified_at / last_commit_at, PAY-418) are NOT
//   standard Jira fields: the SHIP-20 seeder sets the convention
//   (dated lines in the description); the rules parse them there.
import api, { route } from '@forge/api';
import {
  adfToText,
  canonical,
  decodeEntities,
  excerpt,
  hashItem,
  htmlToText,
  sha256Hex,
  splitPageByHeading,
  truncate,
} from './evidence.js';

const MAX_ISSUES = 150;
const MAX_PAGES = 25;
const PAGE_SIZE = 100;

// Stage 2 needs these; the original six fields could not answer
// "who owns it?" (assignee), "is a P0 open?" (priority), "which
// version is the linked ticket in?" (fixVersions) or "when did it
// last change?" (updated). labels/components feed Loop 3 rules.
const JIRA_FIELDS = [
  'key', 'summary', 'description', 'comment', 'issuelinks', 'status',
  'assignee', 'priority', 'labels', 'components', 'fixVersions', 'updated',
];

async function searchJira(jql, nextPageToken) {
  // GET /rest/api/3/search is GONE (HTTP 410) — Atlassian replaced it
  // with POST /rest/api/3/search/jql (JSON body, token pagination).
  const body = {
    jql,
    fields: JIRA_FIELDS,
    maxResults: PAGE_SIZE,
  };
  if (nextPageToken) body.nextPageToken = nextPageToken;
  const res = await api.asApp().requestJira(route`/rest/api/3/search/jql`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`Jira search failed: HTTP ${res.status}`);
  return res.json();
}

async function getJiraIssue(key) {
  const res = await api.asApp().requestJira(route`/rest/api/3/issue/${key}`, {
    query: { fields: JIRA_FIELDS.join(',') },
  });
  // Level-2 linked issues may sit in restricted projects; surface them as
  // Partial Visibility instead of crashing the whole audit.
  if (res.status === 403 || res.status === 404) {
    return { skipped: true, status: res.status };
  }
  if (!res.ok) throw new Error(`Jira issue ${key} failed: HTTP ${res.status}`);
  return { skipped: false, issue: await res.json() };
}

// Remote links on one issue: the exact Confluence pages a human
// explicitly attached to that ticket. Per-issue failure is tolerated
// and recorded in skippedItems so the Partial Visibility Notice surfaces it.
async function getRemoteLinks(key, skippedItems) {
  try {
    const res = await api.asApp().requestJira(route`/rest/api/3/issue/${key}/remotelink`, {});
    if (!res.ok) {
      skippedItems.push({ kind: 'REMOTELINK', id: key, reason: `HTTP ${res.status}` });
      return [];
    }
    const data = await res.json();
    return (data || []).map((l) => ({
      title: (l.object && l.object.title) || null,
      url: (l.object && l.object.url) || null,
    })).filter((l) => l.url);
  } catch (error) {
    console.log(`remotelink ${key} skipped: ${error.message}`);
    skippedItems.push({ kind: 'REMOTELINK', id: key, reason: error.message });
    return [];
  }
}

// Confluence page id from a remotelink URL. Only numeric-id forms
// resolve (/pages/<id>/, ?pageId=<id>); /display/SPACE/title links
// carry no id and are recorded on the issue but not fetched.
function pageIdFromUrl(url) {
  const m = String(url || '').match(/\/pages\/(\d+)(?:\/|$|\?)/) ||
    String(url || '').match(/[?&]pageId=(\d+)/);
  return m ? m[1] : null;
}

async function mapConcurrent(values, limit, fn) {
  const out = new Array(values.length);
  let next = 0;
  async function worker() {
    while (next < values.length) {
      const i = next++;
      out[i] = await fn(values[i], i);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, values.length) }, worker));
  return out;
}

async function searchConfluencePages(spaceKey, skippedItems = []) {
  // The query: option is sent UNENCODED by the Forge proxy, and the raw
  // spaces in CQL break the request (HTTP 400). Inline the query string
  // in the route instead — the route tag encodeURIComponent()s it.
  const cql = `type=page AND space=${spaceKey}`;
  // expand=body.storage: the search endpoint returns each page WITH its
  // body, so no per-page /content/{id} fetch is needed (that endpoint
  // 401s under asApp; the search endpoint does not).
  // Fail-soft: Jira-only installs / missing space / no Confluence
  // permission must degrade doc checks to UNKNOWN, not kill the
  // whole audit. limit+1 so an over-cap space is detected as
  // truncated instead of silently judging a 25-page subset.
  try {
    const res = await api.asApp().requestConfluence(route`/wiki/rest/api/content/search?cql=${cql}&limit=${MAX_PAGES + 1}&expand=body.storage`, {});
    if (!res.ok) {
      skippedItems.push({ kind: 'CONFLUENCE_SEARCH', id: spaceKey, reason: `HTTP ${res.status}` });
      return { results: [] };
    }
    return res.json();
  } catch (error) {
    skippedItems.push({ kind: 'CONFLUENCE_SEARCH', id: spaceKey, reason: error.message });
    return { results: [] };
  }
}

// CQL phrase term: strip characters that would break out of the
// quoted phrase (quote, backslash) — terms come from user-typed
// Fix Version / project fields, never trusted as raw CQL.
function cqlPhrase(term) {
  return String(term || '').replace(/["\\]/g, ' ').replace(/\s+/g, ' ').trim();
}

// Fallback CQL when the space search finds nothing. Text search
// covers title + body in Confluence, so no separate title clause.
// Terms are deduped case-insensitively; empty terms dropped.
export function buildFallbackCql(terms) {
  const seen = new Set();
  const clauses = [];
  for (const term of terms || []) {
    const phrase = cqlPhrase(term);
    if (!phrase || seen.has(phrase.toLowerCase())) continue;
    seen.add(phrase.toLowerCase());
    clauses.push(`text ~ "${phrase}"`);
  }
  if (clauses.length === 0) return null;
  return `type=page AND (${clauses.join(' OR ')}) ORDER BY lastmodified DESC`;
}

// Jira project display name (e.g. MOBL -> "Mobile Dev"): the phrase
// humans actually write in Confluence, unlike the project key.
// Best-effort — any failure just means one fewer fallback term.
async function getProjectName(projectKey) {
  try {
    const res = await api.asApp().requestJira(route`/rest/api/3/project/${projectKey}`, {});
    if (!res.ok) return null;
    const data = await res.json();
    return (data && data.name) || null;
  } catch (error) {
    console.log(`project name lookup skipped: ${error.message}`);
    return null;
  }
}

// Text-search fallback, same endpoint/expand/cap as the space
// search. Fail-closed: any error records a skipped item (surfaced
// in the Partial Visibility Notice) and returns no pages, i.e.
// exactly the pre-fallback behavior — never invented evidence.
async function searchConfluencePagesFallback(terms, skippedItems) {
  const cql = buildFallbackCql(terms);
  if (!cql) return { results: [] };
  try {
    const res = await api.asApp().requestConfluence(route`/wiki/rest/api/content/search?cql=${cql}&limit=${MAX_PAGES + 1}&expand=body.storage`, {});
    if (!res.ok) {
      console.log(`confluence fallback search failed: HTTP ${res.status} — no fallback pages`);
      skippedItems.push({ kind: 'CONFLUENCE_DISCOVERY', id: 'fallback', reason: `text-search fallback failed: HTTP ${res.status}` });
      return { results: [] };
    }
    return res.json();
  } catch (error) {
    console.log(`confluence fallback search skipped: ${error.message}`);
    skippedItems.push({ kind: 'CONFLUENCE_DISCOVERY', id: 'fallback', reason: `text-search fallback failed: ${error.message}` });
    return { results: [] };
  }
}

// Pages from remotelinks, fetched by id. Best-effort: if the id-based
// CQL form ever fails, log, record in skippedItems, and return [] so the
// space fallback still runs and the Partial Visibility Notice surfaces the gap.
async function searchConfluencePagesByIds(ids, skippedItems) {
  if (!ids || ids.length === 0) return { results: [] };
  const cql = `type=page AND id in (${ids.join(',')})`;
  try {
    const res = await api.asApp().requestConfluence(route`/wiki/rest/api/content/search?cql=${cql}&limit=${MAX_PAGES + 1}&expand=body.storage`, {});
    if (!res.ok) {
      console.log(`confluence id-search failed: HTTP ${res.status} — skipping remotelink pages`);
      skippedItems.push({ kind: 'CONFLUENCE_PAGE', id: ids.join(','), reason: `HTTP ${res.status}` });
      return { results: [] };
    }
    return res.json();
  } catch (error) {
    console.log(`confluence id-search skipped: ${error.message}`);
    skippedItems.push({ kind: 'CONFLUENCE_PAGE', id: ids.join(','), reason: error.message });
    return { results: [] };
  }
}

// One ISSUE item + one COMMENT item per comment, in Jira order.
// Structured fields ride in `content` (hashed) for the in-consumer
// Stage 2 rules; `rawExcerpt` is the full normalized text stored
// in Forge SQL for later readers (drawer, verifier, MCP tool).
function issueToItems(issue, remoteLinks) {
  const items = [];
  const fields = issue.fields || {};
  const status = fields.status ? fields.status.name : null;
  const descriptionText = adfToText(fields.description);
  items.push({
    kind: 'ISSUE',
    sourceAri: issue.self || null,
    summary: truncate(`${issue.key}: ${fields.summary || ''}`),
    rawExcerpt: excerpt(`${issue.key}: ${fields.summary || ''}\n${descriptionText}`),
    content: {
      kind: 'ISSUE',
      key: issue.key,
      summary: fields.summary || '',
      status,
      description: descriptionText,
      assignee: fields.assignee
        ? { accountId: fields.assignee.accountId, displayName: fields.assignee.displayName }
        : null,
      priority: fields.priority ? fields.priority.name : null,
      labels: fields.labels || [],
      components: (fields.components || []).map((c) => c.name),
      fixVersions: (fields.fixVersions || []).map((v) => v.name),
      updated: fields.updated || null,
      remoteLinks: remoteLinks || [],
    },
  });
  const comments = (fields.comment && fields.comment.comments) || [];
  for (const comment of comments) {
    const author = comment.author ? comment.author.displayName : 'unknown';
    const body = adfToText(comment.body);
    items.push({
      kind: 'COMMENT',
      sourceAri: issue.self || null,
      summary: truncate(`${issue.key} comment by ${author}: ${body}`),
      rawExcerpt: excerpt(body),
      content: {
        kind: 'COMMENT',
        key: issue.key,
        commentId: comment.id,
        author,
        body,
      },
    });
  }
  return items;
}

// One PAGE_SECTION item per heading section (or one PAGE item when
// the page has no headings). Page titles and headings come back from
// Confluence HTML-escaped ("QA &amp; Stress-Test Checklist"), so they
// are decoded here too — the summary is what the report and the
// Forensic Trace drawer show.
function pageToItems(page, storageHtml, viaRemotelink, viaDiscoveryFallback = false) {
  const sections = splitPageByHeading(storageHtml);
  const title = decodeEntities(page.title || '');
  return sections.map((section) => {
    const text = htmlToText(section.html);
    const heading = section.heading ? decodeEntities(section.heading) : null;
    const isWhole = heading === null;
    return {
      kind: isWhole ? 'PAGE' : 'PAGE_SECTION',
      sourceAri: (page._links && page._links.self) || null,
      summary: truncate(`${title}${heading ? ` — ${heading}` : ''}: ${text}`),
      rawExcerpt: excerpt(text),
      content: {
        kind: isWhole ? 'PAGE' : 'PAGE_SECTION',
        pageId: page.id,
        title,
        heading,
        text,
        viaRemotelink: !!viaRemotelink,
        viaDiscoveryFallback: !!viaDiscoveryFallback,
      },
    };
  });
}

export async function crawlFixVersion({ fixVersion, projectKey = 'SHIP', confluenceSpaceKey = null }) {
  const spaceKey = confluenceSpaceKey || projectKey;
  const rawItems = [];
  const skippedItems = [];
  let truncated = false;

  // --- Level 1: issues carrying the Fix Version (paged, cap 150) ---
  const safeProject = String(projectKey || '').replace(/[^A-Za-z0-9_]/g, '');
  const safeVersion = String(fixVersion || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"');
  const jql = `project = ${safeProject} AND fixVersion = "${safeVersion}" ORDER BY key ASC`;
  // Token pagination (the /search/jql endpoint returns no total).
  let nextPageToken = null;
  let isLast = false;
  const level1 = [];
  while (level1.length < MAX_ISSUES && !isLast) {
    const page = await searchJira(jql, nextPageToken);
    const found = page.issues || [];
    for (const issue of found) {
      if (level1.length >= MAX_ISSUES) break;
      level1.push(issue);
    }
    if (found.length === 0) { isLast = true; break; } // empty page = no more results
    isLast = page.isLast === true;
    nextPageToken = page.nextPageToken || null;
    if (!isLast && !nextPageToken) break; // cannot page further
  }
  if (!isLast) truncated = true;

  // --- Level 2: issues linked from level 1 (cap 150 total) ---
  const seen = new Set(level1.map((i) => i.key));
  const linkedKeys = [];
  for (const issue of level1) {
    for (const link of (issue.fields && issue.fields.issuelinks) || []) {
      const other = link.outwardIssue || link.inwardIssue;
      if (other && other.key && !seen.has(other.key)) {
        seen.add(other.key);
        linkedKeys.push(other.key);
      }
    }
  }
  const level2 = [];
  const level2Keys = linkedKeys.slice(0, Math.max(0, MAX_ISSUES - level1.length));
  if (level2Keys.length < linkedKeys.length) truncated = true;
  const fetchedLevel2 = await mapConcurrent(level2Keys, 10, async (key) => {
    try {
      return { key, fetched: await getJiraIssue(key) };
    } catch (error) {
      // One linked issue 429/500 must not kill the whole audit.
      return { key, fetched: { skipped: true, status: error.message } };
    }
  });
  for (const { key, fetched } of fetchedLevel2) {
    if (fetched.skipped) {
      console.log(`linked issue ${key} skipped: ${fetched.status}`);
      skippedItems.push({ kind: 'ISSUE', id: key, reason: /^\d+$/.test(String(fetched.status)) ? `HTTP ${fetched.status}` : String(fetched.status) });
      continue;
    }
    level2.push(fetched.issue);
  }

  // --- Remote links: Confluence pages explicitly attached to level-1 issues ---
  // Level-1 only (bounds the extra calls). The page ids feed one id-based
  // CQL search below; title-only /display/ links are recorded on the
  // issue but cannot be fetched by id.
  const remoteLinksByKey = {};
  const linkedPageIds = new Set();
  const remoteLinkResults = await mapConcurrent(level1, 10, async (issue) => ({
    key: issue.key,
    links: await getRemoteLinks(issue.key, skippedItems),
  }));
  for (const { key, links } of remoteLinkResults) {
    remoteLinksByKey[key] = links;
    for (const link of links) {
      const pageId = pageIdFromUrl(link.url);
      if (pageId) linkedPageIds.add(pageId);
    }
  }

  for (const issue of [...level1, ...level2]) {
    rawItems.push(...issueToItems(issue, remoteLinksByKey[issue.key] || []));
  }
  const issueCount = level1.length + level2.length;

  // --- Confluence pages in the space (cap 25) ---
  const search = await searchConfluencePages(spaceKey, skippedItems);
  let pages = (search.results || []).slice(0, MAX_PAGES);
  if ((search.results || []).length > MAX_PAGES) truncated = true;
  // Space key != project key (MOBL vs MD): zero pages would make
  // every doc check UNKNOWN by absence even when runbooks exist.
  // Fall back to text search; remotelink merge below dedupes by id
  // against whatever this finds, cap unchanged.
  const discovery = { spaceKey, fallbackUsed: false, fallbackPages: 0 };
  if (pages.length === 0) {
    const projectName = await getProjectName(projectKey);
    const fallback = await searchConfluencePagesFallback(
      [fixVersion, projectKey, projectName],
      skippedItems
    );
    pages = (fallback.results || []).slice(0, MAX_PAGES);
    if ((fallback.results || []).length > MAX_PAGES) truncated = true;
    discovery.fallbackUsed = true;
    discovery.fallbackPages = pages.length;
    console.log(
      `confluence space ${spaceKey} empty — text-search fallback ` +
      `(version/project/name) found ${pages.length} page(s)`
    );
    skippedItems.push({
      kind: 'CONFLUENCE_DISCOVERY',
      id: spaceKey,
      reason: `space ${spaceKey} returned no pages; text-search fallback found ${pages.length} page(s)`,
    });
  }
  const seenPageIds = new Set(pages.map((p) => String(p.id)));
  let pageCount = 0;
  for (const page of pages) {
    // Body rides along in the search response (expand=body.storage).
    const storageHtml =
      (page.body && page.body.storage && page.body.storage.value) || '';
    rawItems.push(...pageToItems(page, storageHtml, false, discovery.fallbackUsed));
    pageCount += 1;
  }

  // --- Remotelink pages outside the space results (cap 25 total) ---
  const extraIds = [...linkedPageIds].filter((id) => !seenPageIds.has(String(id)));
  if (extraIds.length > 0 && pageCount < MAX_PAGES) {
    const slots = MAX_PAGES - pageCount;
    if (extraIds.length > slots) truncated = true;
    const extra = await searchConfluencePagesByIds(extraIds.slice(0, slots), skippedItems);
    for (const page of extra.results || []) {
      if (seenPageIds.has(String(page.id))) continue;
      seenPageIds.add(String(page.id));
      const storageHtml =
        (page.body && page.body.storage && page.body.storage.value) || '';
      rawItems.push(...pageToItems(page, storageHtml, true));
      pageCount += 1;
    }
  }

  // --- [E#] labels + hashes, then the bundle hash ---
  // `content` rides along in-memory only (never persisted): the Stage 2
  // rule engine reads the structured fields (assignee, priority,
  // fixVersions) from it. The DAL ignores the extra key.
  const items = rawItems.map((raw, i) => {
    const evidenceId = `E${i + 1}`;
    return {
      evidenceId,
      kind: raw.kind,
      sourceAri: raw.sourceAri,
      summary: raw.summary,
      rawExcerpt: raw.rawExcerpt || '',
      sha256: hashItem(raw.content),
      content: raw.content,
    };
  });
  const bundleSha256 = sha256Hex(
    canonical(items.map((it) => it.sha256))
  );

  console.log(
    `crawl ${fixVersion}: ${issueCount} issues, ${pageCount} pages (${extraIds.length} via remotelink, fallback=${discovery.fallbackUsed}), ${items.length} evidence items, skipped=${skippedItems.length}, truncated=${truncated}`
  );
  return {
    items,
    counts: { issues: issueCount, pages: pageCount, items: items.length },
    bundleSha256,
    truncated,
    skippedItems,
    discovery,
  };
}
