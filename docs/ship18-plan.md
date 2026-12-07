# SHIP-18 — Bounded async crawler + [E#] evidence registry (prep outline)

Ticket (verified from Jira Nov 28): SHIP-18, parent SHIP-1, fixVersion v0.1-spike, status To Do.
> "start_release_audit enqueues async consumer (timeoutSeconds 300) and returns audit_id in <1s; crawler uses api.asUser(); caps depth <=2, <=150 work items, <=25 Confluence pages; chunks by Confluence heading + Jira comment; per-item and bundle SHA-256; writes to Forge SQL."

Plan anchor: final-plan.md Stage 1 — deterministic crawler + `[E#]` evidence registry (Async consumer, `asUser()`, depth ≤2, ≤150 issues, ≤25 pages).

## What already exists (do not rebuild)
- `startReleaseAudit` stub enqueues to the `audit-orchestrator` queue and returns `audit_id` in <1s (already meets the first half of the ticket).
- `auditOrchestrator` consumer exists (does the spike SQL round-trip today — replace its body with the real crawl).
- DAL (`src/storage/dal.js`): `createAudit`, `updateAudit` (status/verdict/bundle_sha256), `addEvidenceItem`, `listEvidence`, `getEvidenceItem`. Tables exist via migration v001.
- Consumer timeout is 300s in the manifest (`audit-orchestrator-fn`).

## Files to create
- `src/crawler/crawlFixVersion.js` — the crawl itself: JQL search by fixVersion (paginate, cap 150), follow issue links to depth ≤2, fetch linked Confluence pages (cap 25, via CQL/pages API), all reads via `api.asUser()`.
- `src/crawler/evidence.js` — chunking + hashing: Confluence pages split by heading, Jira issues split by comment; assign sequential `[E#]` ids per audit (E1, E2, …); per-item SHA-256 over canonical content; bundle SHA-256 over the sorted item hashes.
- Wire-up: `auditOrchestrator` consumer calls the crawler, persists items via `addEvidenceItem`, writes `bundle_sha256` + status via `updateAudit`.

## Design rules (from the plan — do not re-decide)
- All reads through `api.asUser()` (the invoking user's permissions; unreadable items surface a Partial Visibility Notice, never invented content).
- Caps are hard stops, not targets: stop at 150 work items / 25 pages / depth 2 and record the truncation in the audit.
- Hashes are over canonical content (stable field order), so a re-run of an unchanged release produces the same bundle hash (cache-first check for Stage 3 later).
- No LLM in this ticket — the crawler is deterministic only (Stage 2 rules and Stage 3 LLM come in SHIP-19/21).

## First step when starting (branch is 1 commit behind main)
On de-lab, before writing code:
```
git fetch origin
git checkout friday/phase1-platform-spike
git merge origin/main
```
Fast-forwards the branch to the PR #1 merge (a251732); the trees are already identical, so this only moves the pointer.

## Verification (acceptance)
1. Console → Start audit with fixVersion `v0.1-spike` → returns `audit_id` in <1s.
2. Consumer log shows the crawl completing; `evidence_items` holds one row per chunk for the SHIP issues (38 issues, under the 150 cap) with `[E#]` ids and SHA-256s.
3. `getAuditReport` returns the audit with `bundle_sha256` set.
4. Re-run the same audit → same bundle hash (determinism check).
