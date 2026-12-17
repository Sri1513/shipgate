// ShipGate — Teamwork Graph graceful degradation.
//
// Proven live Dec 16: the curated Graph query can return HTTP 503
// PERMISSION_RATE_LIMITED. Graph hierarchy is diagnostics only —
// the audit verdict never depends on it — so a rate-limited Graph
// must degrade to a reported 'degraded' status with whatever
// partial hierarchies were already fetched, never throw, never
// retry-storm the remaining issues, and never fabricate edges.

export function isGraphRateLimited(status, errorText) {
  if (status === 503 || status === 429) return true;
  const text = String(errorText || '');
  return /PERMISSION_RATE_LIMITED|rate.?limit|HTTP 503|HTTP 429/i.test(text);
}

// Fold per-issue outcomes into one diagnostics status:
// - 'ok'       every queried issue returned a hierarchy
// - 'degraded' Graph rate-limited (503/429); partial or no data,
//              retryable later, verdict unaffected
// - 'error'    every issue failed for a non-rate-limit reason
export function summarizeGraphOutcome({ queried, hierarchies, errors, rateLimited }) {
  if (rateLimited) return 'degraded';
  if (queried > 0 && hierarchies === 0 && errors > 0) return 'error';
  return 'ok';
}
