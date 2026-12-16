// ShipGate — Per-audit Partial Visibility metadata stored in Forge KVS (SHIP-27).
//
// Why this file exists:
// Stage 1 crawls Jira & Confluence via `api.asApp()` (since async consumers
// carry no user token — proven Nov 28). When linked items cannot be fetched
// (e.g., restricted level-2 issue returning HTTP 403/404, inaccessible
// remotelink page, or hitting the 150-issue / 25-page hard crawl caps),
// ShipGate NEVER invents missing content. Instead, it records the skipped
// items and surfaces an explicit Partial Visibility Notice in `getAuditReport`
// and in the Release Readiness Console.
//
// Storing this small metadata record in Forge KVS avoids altering the locked
// 7-table Forge SQL schema and requires zero new OAuth scopes.

import { kvs } from '@forge/kvs';

function visibilityKey(auditId) {
  return `audit-visibility:${auditId}`;
}

// Build a deterministic human-readable Partial Visibility Notice string, or
// return null when every crawled source was readable and within hard caps.
export function buildVisibilityNotice({ truncated = false, skippedItems = [] } = {}) {
  const skipped = Array.isArray(skippedItems) ? skippedItems : [];
  if (!truncated && skipped.length === 0) return null;

  const parts = [];
  // Discovery entries are not unreadable items — the assumed
  // Confluence space was empty and a text-search fallback ran (or
  // failed). Name that plainly instead of counting it as skipped.
  const discovery = skipped.filter((s) => s && s.kind === 'CONFLUENCE_DISCOVERY');
  const unreadable = skipped.filter((s) => !s || s.kind !== 'CONFLUENCE_DISCOVERY');
  for (const entry of discovery) {
    parts.push(`Confluence discovery: ${entry.reason}`);
  }
  if (unreadable.length > 0) {
    parts.push(`${unreadable.length} linked item(s) could not be read under app permissions or fetch limits`);
  }
  if (truncated) {
    parts.push('crawl reached the hard safety cap (150 issues or 25 Confluence pages)');
  }
  return (
    `Partial Visibility Notice: ${parts.join('; ')}. ` +
    'ShipGate never invents unreadable content — inspect skipped sources before shipping.'
  );
}

export async function saveAuditVisibility(
  auditId,
  { truncated = false, skippedItems = [] } = {},
  store = kvs
) {
  if (!auditId) return null;
  const skipped = Array.isArray(skippedItems) ? skippedItems.slice(0, 50) : [];
  const notice = buildVisibilityNotice({ truncated: !!truncated, skippedItems: skipped });
  const record = {
    truncated: !!truncated,
    skippedCount: skipped.length,
    skippedItems: skipped,
    notice,
  };
  // Only write to KVS when there is a real visibility gap to report, keeping KVS tidy.
  if (notice) {
    try {
      await store.set(visibilityKey(auditId), record);
    } catch (err) {
      console.warn('saveAuditVisibility skipped:', err?.message || err);
    }
  }
  return record;
}

export async function getAuditVisibility(auditId, store = kvs) {
  if (!auditId) {
    return { truncated: false, skippedCount: 0, skippedItems: [], notice: null };
  }
  try {
    const stored = await store.get(visibilityKey(auditId));
    if (stored && typeof stored === 'object') {
      return {
        truncated: !!stored.truncated,
        skippedCount: Number(stored.skippedCount || 0),
        skippedItems: Array.isArray(stored.skippedItems) ? stored.skippedItems : [],
        notice: stored.notice || null,
      };
    }
  } catch (err) {
    console.warn('getAuditVisibility skipped:', err?.message || err);
  }
  return { truncated: false, skippedCount: 0, skippedItems: [], notice: null };
}
