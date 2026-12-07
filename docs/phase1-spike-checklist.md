# ShipGate — Phase 1 (Days 1–2) Platform Spike Checklist

**Contest:** Codegeist 2026 · **Deadline:** Dec 22, 2026, 12:00 PM PT · **Today:** Nov 25, 2026 (27 days left)
**Branch:** `friday/phase1-platform-spike` (cut Nov 26 on de-lab; no commits yet — scaffold is the first commit)

## Invariants held from the spec (P0)
- Forge-only: zero external backend, zero external vector DB, zero external LLM keys. Compute on Forge, state in Forge SQL + KVS, LLM via `@forge/llm` inside Atlassian's trust boundary.
- Never invent evidence: 5-layer fail-closed epistemics (closed-world `[E#]` registry, mechanical-first rules, 4-state taxonomy, deterministic post-verification, drift invalidation to `STALE`).
- All reads via `api.asUser()`; Partial Visibility Notice under non-admin permissions.
- Write-backs need a single-use `commit_token` bound to `bundle_sha256`, minted by a human click.
- No fake Forge APIs: anything marked **VERIFY** below must be confirmed against current Forge docs / live deploy behavior, never guessed.

## 1. Site & environment prerequisites
- [x] Atlassian Cloud **developer site** (free) with **Jira Software + Confluence + Rovo** enabled, and **admin rights** to install Forge apps. Record the site URL: `https://sriomkar.atlassian.net` (created Nov 26; Jira + Confluence confirmed, Rovo status still to check).
- [ ] Rovo enabled on that site — **VERIFIED ABSENT Nov 28** (browser check: no Rovo icon/entry anywhere, `/rovo` and `/rovo/chat` are dead links); the Nov 26 Standard order (25 Rovo credits) evidently never activated or Rovo was never switched on — decision still open. Teamwork Graph reachable (confirm `customQuery` works — see test 8).
- [x] Node.js **22.x** (`node --version`) — Forge CLI 16.0.0 requires 22.x/24.x, npm, Forge CLI installed. *(Installed on de-lab Nov 26: Node v22.23.5, npm 10.9.9, Forge CLI 16.0.0 (upgraded from 14.2.0, pinned); `forge login` done via env vars.)*
- [x] Atlassian account with Forge developer access; `forge login` completed.
- [ ] Forge LLM billing/credits confirmed (check developer console — a blocked billing state fails the spike even if code is right).

## 2. Forge CLI commands (in order)
```bash
node --version            # must be 22.x (or 24.x) — Forge CLI 16.0.0 requires 22.x/24.x
npm install -g @forge/cli
forge --version
forge login
forge create              # name: shipgate; pick the closest template offered (verify template names at run time — do not guess); "Empty" is fine
cd shipgate
forge deploy              # first deploy, before any install
forge install             # select the dev site + Jira and Confluence products
forge tunnel              # local iteration (keep running during spike tests)
forge lint                # must be clean before calling the spike done
forge logs                # tail during every verification test
forge environments list   # confirm development + production exist
# Later, once the spike passes:
forge deploy -e production
forge install --upgrade
```

## 3. `manifest.yml` skeleton (spike scope only)
Modules with keys I am confident about are written out. Anything marked **VERIFY** must be confirmed against the current Forge docs / live behavior at spike time — do not guess properties.

```yaml
modules:
  rovo:agent:
    - key: shipgate-reviewer
      name: ShipGate Reviewer
      description: Evidence-grounded release readiness reviewer for Jira Fix Versions.
      prompt: |
        You are ShipGate. Audit Jira Fix Versions using only cited evidence [E#].
        Never invent evidence. Missing, stale, or inaccessible evidence => UNKNOWN or BLOCKED.
      # VERIFY: exact properties for binding actions + skills (actions: / skills: lists) in current rovo:agent docs.
  # VERIFY (Preview): rovo:skill module shape — confirm exact properties (skill file path key) in current docs.
  # rovo:skill:
  #   - key: release-evidence-audit
  #     name: Release Evidence Audit
  #     description: Playbook for auditing a Fix Version's evidence ledger.
  # VERIFY (Preview): rovo:mcp module shape — confirm exact properties (tools binding) in current docs. Max 1 per app.
  # rovo:mcp:
  #   - key: shipgate-mcp
  #     name: ShipGate MCP
  #     description: Read-only audit and release-gate check tools for external MCP clients.
  # VERIFY: whether an `llm` manifest module is required or @forge/llm is code-only; verify model IDs (claude-haiku-5-5, claude-sonnet-5, claude-opus-5-5) against current @forge/llm docs.
  # llm:
  #   - key: shipgate-llm
  #     model: [claude]
  sql:
    - key: shipgate-ledger
  action:
    - key: start-release-audit
      function: start-release-audit
      name: Start Release Audit
      description: Enqueues an async audit and returns audit_id in <1s.
    - key: get-audit-report
      function: get-audit-report
      name: Get Audit Report
      description: Returns the verified gate report for an audit_id.
    - key: check-release-gate
      function: check-release-gate
      name: Check Release Gate
      description: Read-only gate verdict for a Fix Version (used by Rovo + rovo:mcp).
  consumer:
    - key: audit-orchestrator-consumer
      queue: audit-orchestrator
      function: audit-orchestrator
      timeoutSeconds: 300
  jira:projectPage:
    - key: release-readiness-console
      resource: console
      resolver:
        function: console-resolver
      title: Release Readiness
  trigger:
    - key: issue-updated-drift
      events:
        - avi:jira:updated:issue
      function: drift-recheck
  scheduledTrigger:
    - key: nightly-waiver-expiry-job
      interval: daily
      function: expire-waivers
resources:
  - key: console
    path: static/console/build
permissions:
  scopes:
    - read:jira-work
    - read:jira-user
    - write:jira-work
    - read:confluence-content.all
    - read:confluence-space.summary
    - write:confluence-content
    - read:graph:issue:jira
    - read:graph:page:confluence
    - read:graph:user:atlassian
    - read:graph:team:atlassian
    - storage:app
  # VERIFY: final scope list via `forge lint` + the install-time scope prompt. Add nothing speculative.
app:
  id: ari:cloud:ecosystem::app/<app-uuid>   # filled in by `forge create` / deploy
  name: ShipGate
```

## 4. Verification tests (spike passes only if ALL pass)
1. `forge deploy` succeeds with zero errors; `forge lint` clean.
2. `forge install` succeeds on the dev site; app appears in Jira (project page) and Rovo agent list. **PASSED Nov 28 — Jira + Confluence installs complete; Release Readiness project page renders live in Jira (browser-verified, Dev badge). Rovo agent list uncheckable (no Rovo Chat).**
3. Rovo agent answers in Rovo Chat and can invoke `check-release-gate` (stub response OK at spike). **BLOCKED Nov 28 — Rovo Chat is absent from the site (see §1 and §11); cannot run until Rovo appears. The handler itself is PROVEN via the Console button (check-gate returned the UNKNOWN stub for v0.1-spike Nov 28) — only the Rovo-agent half is outstanding.**
4. `rovo:skill` (Preview) loads — agent references the `release-evidence-audit` playbook. If Preview errors, **record the exact error and fall back to action-only**; do not guess a fix.
5. `rovo:mcp` (Preview) endpoint reachable at `https://mcp.atlassian.com/forge/<app-uuid>`; OAuth 2.1 flow works from MCP Inspector; at least one read-only tool is listed. **PASSED Nov 28 20:25 EST — VS Code 1.148.0 + Copilot connected, discovered 4 tools, and Copilot called `check-release-gate` for v0.1-spike returning the UNKNOWN stub verdict ("Spike stub — evidence ledger not built yet", no blockers). The call was briefly blocked by a Copilot "managed policy" refusal, but Policy Diagnostics showed no actual policy (0 keys, gate inactive, enforcement not enforced) — the managed_settings fetch had 404'd, so the runtime failed closed; the block cleared via GitHub sign-out/sign-in in VS Code (fresh policy fetch, confirmed Nov 28 20:32).**
6. `@forge/llm` returns a structured response (Haiku) inside an `action` within the 55s limit; billing/credits not blocking. **PASSED Nov 28 (Console button, v2.1.0) — Haiku returned exactly `{"ok": true}`, 32 input / 9 output tokens, a few seconds, no billing/payment/credits error.**
7. Forge SQL round-trip: create table + insert + select works; note the 1 GiB prod cap and no-foreign-keys rule. **PASSED Nov 28 (Console button, v2.1.0) — consumer's executeDDL + INSERT + SELECT logged `spike_check rows: [{"id":"spike-1795910669518","note":"spike round-trip"}]`.**
8. Teamwork Graph `customQuery`: one saved Cypher query returns cross-product relationships (issue → team → page) on the dev site. If it returns empty or errors, record the exact behavior — do not assume scopes are the cause. **PASSED Nov 28 (v2.4.0, Console button, two curated queries): `atlassianUserAssignedJiraWorkItems` returned 0 edges (correct — no SHIP issue has an assignee, verified via Jira REST); `atlassianUserReportedJiraWorkItems` returned 25 real rows (SHIP-1..SHIP-25, keys + summaries + "To Do" status, pageInfo hasNextPage true — 25 of 38, page cap).** Two corrections on the way: Atlassian's docs example uses field `title`, which the live schema rejects ("Field 'title' in type 'JiraWorkItem' is undefined") — use `summary`. Scope note: proven via CURATED queries (no registration needed); the persisted customQuery (saved Cypher + queryKey, via the TWG Query Builder) is Sprint 3 (SHIP-26).
9. Async consumer: enqueue an event → `audit-orchestrator-consumer` runs and completes well under 900s. **PASSED Nov 28 (Console button, v2.1.0) — Start audit queued spike-1795910669518 (job 73ebd1bf-4fd8-4989-9879-aa65d6423854); consumer received the event 00:04:31 UTC and the SQL round-trip logged 00:04:33 — ~4s end to end.**
10. Trigger: edit a Jira issue → `issue-updated-drift` fires (visible in `forge logs`). **PASSED Nov 28 — adding label `spike-test` to SHIP-6 fired it; log line `drift-recheck stub — issue updated` appeared in `forge logs -e development` within 30s. A comment on the same issue did NOT fire it — field edits fire `avi:jira:updated:issue`, comments don't (as observed). Note: `forge logs -f` takes the FUNCTION key (`drift-recheck-fn`), not the trigger key. Also: plain `forge logs` prints recent lines and exits when there are none — empty output means no invocations yet, not a broken tail.**
11. (Deferred to Phase 3 / v2 — NOT part of the spike): `webtrigger` HMAC ingest, `graph:connector`, `jira:issuePanel`, `confluence:macro`, `confluence:contentBylineItem`.

## 5. Repository folder structure
```
shipgate/
├── manifest.yml
├── package.json
├── tsconfig.json
├── README.md
├── src/
│   ├── crawler/        # Stage 1: deterministic evidence crawler (asUser)
│   │   ├── jiraClient.ts
│   │   ├── confluenceClient.ts
│   │   ├── graphClient.ts
│   │   └── evidenceRegistry.ts      # [E#] assignment + SHA-256 hashing
│   ├── rules/          # Stage 2: deterministic rule engine (zero LLM)
│   │   ├── staleQa.ts
│   │   ├── migrationSafety.ts
│   │   ├── dependencyDrift.ts
│   │   ├── runbookReadiness.ts
│   │   ├── waiverExpiry.ts
│   │   └── configDrift.ts
│   ├── llm/           # Stage 3: scoped @forge/llm (semantics only)
│   │   ├── haikuExtractor.ts
│   │   ├── sonnetSynthesizer.ts
│   │   ├── schemas.ts               # strict JSON: evidence_ids[] + verbatim_quote
│   │   └── prompts.ts
│   ├── verifier/       # Stage 4: fail-closed forensic verifier
│   │   ├── idValidator.ts
│   │   ├── quoteVerifier.ts         # exact-substring check
│   │   ├── mechanicalOverride.ts    # Stage 2 BLOCKED beats LLM READY
│   │   ├── stalenessCheck.ts
│   │   └── ablation.ts              # P0 evidence-ablation re-check
│   ├── storage/        # Forge SQL + KVS
│   │   ├── sql.ts
│   │   ├── migrations.ts
│   │   ├── ledger.ts                # audits / evidence_items / gate_results / waivers / commit_tokens
│   │   └── policyPacks.ts           # KVS: Standard Cloud Service + GenAI/LLM Feature Release
│   ├── actions/        # Forge action handlers (shared by rovo:agent + rovo:mcp)
│   │   ├── startReleaseAudit.ts
│   │   ├── getAuditReport.ts
│   │   ├── inspectEvidenceItem.ts
│   │   ├── proposeWriteback.ts
│   │   ├── commitWriteback.ts       # commit_token + bundle_sha256 enforcement
│   │   └── checkReleaseGate.ts
│   ├── consumers/      # Async Events entry points (thin; logic lives in crawler/rules)
│   │   ├── auditOrchestrator.ts
│   │   └── driftRecheck.ts
│   ├── skills/         # rovo:skill SKILL.md playbooks (<=500 lines each)
│   │   ├── release-evidence-audit/SKILL.md
│   │   ├── migration-and-runbook-check/SKILL.md
│   │   └── exception-and-signoff-gate/SKILL.md
│   ├── ui/             # UI Kit / Custom UI surfaces
│   │   ├── console/    # jira:projectPage — console, filters, Forensic Trace drawer, waiver modal, seeder button
│   │   ├── issuePanel/ # jira:issuePanel — per-issue gate contribution
│   │   ├── macro/      # confluence:macro + contentBylineItem badge
│   │   └── shared/     # shared components + types
│   └── seeder/         # 1-click demo data (Payments API v2.4.0)
│       ├── seedRelease.ts
│       └── cleanupDemo.ts
├── static/
│   └── console/build/  # Custom UI build output (if Custom UI)
└── tests/
    ├── ablation/       # strip-evidence regression suite (READY must flip to UNKNOWN/BLOCKED)
    └── adversarial/    # contradictions, prompt injection in Jira comments, missing rollbacks
```

## 6. Ambiguities & prerequisites I need from you before the first commit
1. **Forge CLI status:** Is Forge CLI installed and logged in (`forge login`)? What does `node --version` say on your machine?
2. **Dev site URL:** What is your Atlassian Cloud developer site URL, and does it have Jira + Confluence + Rovo enabled with you as admin? (Is your "Jira portal" a free dev site or a work site? Judges need a clean site, so a dedicated dev site is preferred.)
3. **Rovo / Teamwork Graph:** Is Rovo enabled on that site? Have you ever run a Teamwork Graph query there?
4. **Repo home:** Where does ShipGate live — new public GitHub repo `Sri1513/shipgate`? (Public is needed for the open-source companion `SKILL.md`.) Should I create it, or will you?
5. **Forge LLM billing:** Is there a payment method / credits on file for Forge LLM usage, or do we need to check that first?
6. **Branch confirmation:** Confirm branch name `friday/phase1-platform-spike` and that no code goes to `main` without your review (standing rule).

## 7. Nov 26 update — Gemini verification round (folded in)

- **Marketplace:** "submitted for review" qualifies per Devpost rules (listing link OR review-ticket link). Still submit ≥10 days early.
- **Model IDs (canonical, updated):** `claude-haiku-5-5`, `claude-sonnet-5-5`, `claude-opus-5-5`. Avoid 4.5/4.6 IDs. Rates per 1M in/out tokens: Haiku $0.50/$2.50, Sonnet $2/$10, Opus $4/$20. No free quota; Codegeist provides zero LLM credits.
- **Gotcha #1 — Realtime in Async Events:** default `publish()` is NOT supported in Async Events/webtriggers. **Spike decision: 2-second polling of `audits.status` in Forge SQL for progress (Phase 1–2).** `publishGlobal()` + signed `realtimeToken` is a Phase 3 upgrade. Add a spike test: poll `audits.status` after enqueueing an audit and confirm the status transitions land.
- **Gotcha #2 — LLM circuit-breaker (Stage 3, from Day 1):** cache-first on `bundle_sha256`; per-audit LLM call cap; no automatic Async Event retries on LLM billing/schema errors. Add a spike test: re-running an audit with an unchanged bundle returns the cached result with zero new LLM calls.
- **Rovo plans:** Free plans carry no Rovo credits; Standard/Premium/Enterprise do. Keep the no-Rovo demo path in the spike (Console + Macro + `rovo:mcp` must work without Rovo Chat).
- **Forge Realtime:** GA since Jun 30, 2026, 50 ops/sec per install — deferred to Phase 3 per Gotcha #1.

## 8. Nov 28 update — ShipGate Live (Loops 2 + 3 land in Phase 3)

- Loops 2 (Rollback Governor, `src/governor/`) + 3 (Self-Evolving Rule Engine, `src/evolution/`) do NOT change the spike. Phase 1–2 stay on the Pre-Deploy spine + verifier + seeder. Webtrigger ingest was already deferred to Phase 3 — consistent.
- New tables (Phase 3): `deploy_soak_events`, `custom_rules`. New MCP tool (Phase 3): `validate_remediation_action` (4th tool, verdict-only).
- Demo climax: final 45s = Simulate Spike → blocked rollback (PAY-412) → Learn From Incident → SHADOW rule.
- Site URL: `sriomkar.atlassian.net` (verified). The Gemini doc's "sriomkard" spelling is wrong — do not use it.
- Citations for Loops 2–3 verified live Nov 28 (all 6 real): OpsHarness 2608.25661, PILOT 2608.18637 (Taobao recsys paper — cite only the Memory Curator mechanism), Knsight EMNLP 2026 Industry, Incident-Arena 2610.00648, Delegation Study 2611.10058, Adaptive RAG 2606.05658. Do NOT use the 91.7% or 55.8–67.8% figures in Devpost until checked — neither was found in the papers.

## 9. Task 2 corrections — verified live Nov 28 (do not re-guess these)

- **Queue is `@forge/events`, NOT `@forge/api`.** Verified: `@forge/api` 8.5.1 contains zero mention of Queue (grep of the whole package). Atlassian docs (Async Events API) confirm: `import { Queue } from '@forge/events'; const queue = new Queue({ key: 'audit-orchestrator' }); await queue.push({ body: { ... } })` — the payload MUST be wrapped in `body:`; the consumer reads it back as `event.body`. `push` returns `{ jobId }`. Installed: `@forge/events` ^3.0.11.
- **`timeoutSeconds` goes on the `function` module entry, not the `consumer`.** The checklist §3 put it under `consumer` — the long-running-function docs put it on the function. Task 2 manifest puts `timeoutSeconds: 300` on the `audit-orchestrator` function entry.
- **Forge SQL: DDL and DML are separate calls.** `sql.executeDDL(query)` for CREATE TABLE; `sql.executeRaw(query)` for INSERT/SELECT. `executeRaw` takes a single string (no params). Result has `.rows`. Installed: `@forge/sql` ^4.0.11.
- **@forge/llm:** `import { chat } from '@forge/llm'; await chat({ model: 'claude-haiku-5-5', messages: [{ role: 'user', content: '...' }] })`. Installed: `@forge/llm` ^1.1.0.
- **@forge/resolver:** `resolver.define(key, cb)` + `export const consoleResolver = resolver.getDefinitions()`. Installed: `@forge/resolver` ^2.0.2.
- **Template is JavaScript, not TypeScript.** The rovo-agent template scaffolded `src/index.js`, no tsconfig, and its AGENTS.md says vanilla JS. **Decision (Nov 28): stay in JS for the spike** — easier for Omkar to read, and the spike tests the platform, not the language. TypeScript conversion is a later call, not a spike blocker.
- **rovo:skill / rovo:mcp left OUT of the first Task 2 deploy** (Preview shapes, unverified). They get a second deploy after the core passes; if Preview errors, record the exact error and fall back to action-only.
- **`.gitignore` with `node_modules/` is required** — the template ships without one; without it `git add -A` would commit node_modules. Added Nov 28.
- **Deps installed Nov 28:** `@forge/api` ^8.5.1, `@forge/events` ^3.0.11, `@forge/llm` ^1.1.0, `@forge/resolver` ^2.0.2, `@forge/sql` ^4.0.11.
- **`forge lint` fixes (Nov 28, 10 errors → clean):** (1) Module keys must be unique across ALL modules — action keys collided with function keys; function keys now carry a `-fn` suffix (`start-release-audit-fn`, etc.), all 8 `function:` references updated. (2) Rovo action verbs are NOT HTTP verbs — allowed: CREATE/UPDATE/DELETE/TRIGGER/GET; `start-release-audit` uses TRIGGER. (3) `sql` module requires `engine: mysql` (only supported value). (4) scheduledTrigger interval values: fiveMinute/hour/day/week — `daily` is wrong, use `day`. (5) The `app:` block takes NO `name` property. (6) **The sneaky one:** every action input REQUIRES a `description` — without it the whole action fails all schema variants and lint reports a misleading "action required properties" error at the agent's actions list. The template's inputs had descriptions; mine didn't. (7) `forge lint --fix` DID add the missing `llm` module (`llm: - key: llm, model: - claude`) but fixed 0 of the errors and silently reformats YAML (`|` → `>` folds); hand-fix the rest. (8) scheduledTrigger `function:` IS valid — the lint error about it was a cascade from the bad `interval: daily`; it cleared once the interval was fixed. The linter's reported line can point at the agent's actions list while the real fault sits in an action's inputs — when stuck, run the package's own validator (`@forge/manifest` `validate()`) for the true errors.
- **Lint CLEAN Nov 28** — `forge lint` reports "No issues found." Next: commit + push, `forge deploy`, `forge install`.
- **`api.asUser()` FAILS in async consumers (proven live Nov 28, SHIP-18):** the consumer runs with no user context, so the first `asUser()` call 401s with `AUTH_TYPE_UNAVAILABLE` (`PROXY_ERR: Forge platform failed to process runtime HTTP request`). The crawler must read via **`api.asApp()`** (the app's own granted scopes). `asUser()` is only valid where a user is present (resolver/UI invocations, Rovo actions — which is why the test-8 graph call worked from the Console button). This corrects the plan's Stage 1 line "all reads via api.asUser()" — it holds for user-invoked paths; the consumer reads as the app.
- **Confluence content search needs the `search:confluence` scope** (proven live Nov 28, SHIP-18): `GET /wiki/rest/api/content/search` is NOT covered by `read:confluence-content.all` — lint errors `permission-scope-required` until the scope is added to the manifest. Adding a scope makes the next deploy a MAJOR version bump: `forge deploy` stops with "1 approval requested" and needs `--approve MAJOR_VERSION_RULE` (v2.5.0 → v3.0.0).
- **GET `/rest/api/3/search` is GONE — HTTP 410** (proven live Nov 28, SHIP-18): Atlassian removed the GET search endpoint. Replacement is **`POST /rest/api/3/search/jql`** with a JSON body `{ jql, fields: [...], maxResults, nextPageToken }` (verified live from de-lab: returns real SHIP issues). It uses **token pagination** (`isLast` + `nextPageToken`) and returns **no `total`** — page until `isLast` or the cap. `GET /rest/api/3/issue/{key}` and Confluence `GET /wiki/rest/api/content/search` still work. Also observed: the async consumer **retries a failed event** (same audit failed twice, ~25s apart) — the COMPLETE guard + clearEvidence make re-runs safe.
- **The Forge `query:` option is sent UNENCODED (proven live Nov 28, SHIP-18):** `requestConfluence(..., { query: { cql: 'type=page AND space=SHIP' } })` 400s — the raw spaces in CQL break the request (the same CQL works via curl with `%20`). Fix: **inline the query string in the `route` template** (`route\`...?cql=${cql}&limit=${MAX_PAGES}\``) — the route tag `encodeURIComponent()`s interpolated params once it sees `?`. Values without spaces/commas (e.g. `fields: 'key,summary,...'`) pass through `query:` fine, which is why the Jira issue fetch worked. **CORRECTED Nov 29: the `query:` option was innocent on the second failure — inlining `expand=body.storage` in the route did NOT fix the page-body 401 (v3.4.0 still failed). The real rule is endpoint-based: under `asApp()`, the Confluence SEARCH endpoint works but the per-page `GET /wiki/rest/api/content/{id}` 401s, even with `read:confluence-content.all` granted and the same call returning 200 with a user token. Fix (v3.5.0): ask the search for `expand=body.storage` and read each page's body straight out of the search response — no per-page fetch at all. Rule going forward: under asApp, use the search endpoint for Confluence content; do not call /content/{id}.** **Shell lesson: never put backticks in an exec/heredoc command string — the shell eats them as command substitution and corrupts the file (Nov 28: corrupted crawlFixVersion.js, recovered by editing the local copy and re-uploading). Patch JS files locally with the file tools, then scp.**
- **Forge SQL schema changes need an existence check (Nov 30, migration v002):** there is no reliable `ADD COLUMN IF NOT EXISTS` — the v002 step queries `INFORMATION_SCHEMA.COLUMNS` (`TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ... AND COLUMN_NAME = ...`) and runs `ALTER TABLE ... ADD COLUMN` only when the count is 0, so re-running the migration is safe. Pattern lives in `src/storage/migrations.js` (`ensureRawExcerptColumn`). Same rule for any future v003+: check first, alter second.
- **Stage 1 patch lessons (Nov 30, verified against the code):** (1) a 500-char summary cannot support an exact-quote check — store the full chunk text (`raw_excerpt` TEXT, cap 6000). (2) The Jira field list is the Stage 2 contract: `assignee/priority/labels/components/fixVersions/updated` must be fetched or the rules have nothing to read. (3) `htmlToText()` must decode entities (`&amp;`, `&ndash;`, …) or the LLM's `&` fails the stored `&amp;` substring check. (4) Jira `GET /rest/api/3/issue/{key}/remotelink` returns explicitly linked Confluence pages — one call per level-1 issue, page id from `/pages/<id>/` or `?pageId=<id>`; fetch bodies via an id-based CQL search (`type=page AND id in (...)`), best-effort (log + continue on failure).

## 10. Second deploy (rovo:skill + rovo:mcp) — shapes verified Nov 28 by lint in a temp copy

Prep files: `~/workspace/codegeist-2026/spike2/` (`manifest.yml` + `skills/` ×3 stubs). Validated Nov 28 in a throwaway copy `/tmp/shipgate-skill-test` on de-lab — `forge lint`: **"No issues found."** The real repo was NOT touched. The second deploy applies these to the real manifest; it still waits on the core spike tests passing.

- **rovo:skill shape (lint-clean):**
  ```yaml
  rovo:skill:
    - key: release-evidence-audit
      source:
        dir: skills/release-evidence-audit
      dependencies:
        tools:
          - check-release-gate
  ```
  Agent binds skills via `skills: [release-evidence-audit, ...]` on `rovo:agent`. `source: {dir: ...}` object form is CORRECT (docs + Bitbucket example agree).
- **`dependencies.tools` = plain STRING list of action keys.** NOT `- action: <key>` objects — that form fails with "references undefined action module with key '[object Object]'" (7 errors, reported misleadingly at the agent's `skills:` lines, not at the tools entries — same misdirected-position lesson as §9).
- **SKILL.md frontmatter:** `name` must match the directory name, ≤55 chars, lowercase/numbers/single hyphens. `description` — keep ≤100 chars (a long description trips a 100-char limit). **`allowed-tools` = SPACE-delimited string** (`allowed-tools: check-release-gate get-audit-report`) — NOT comma-separated, NOT a YAML list. The linter enforces an exact match between `allowed-tools` and manifest `dependencies.tools`.
- **SKILL.md body must document how it uses EACH declared tool by name** (else a lint warning). A "Tools:" line naming each tool + its use satisfies it.
- **app.rovo (required from Jan 5, 2027 for apps with rovo:skill/rovo:mcp; add from day one):** `tag` ≤8 chars (`shipgate` = 8 ✓), `description` ≤100 chars, `keywords` TOTAL ≤50 chars across all keywords. Current values: tag `shipgate`, description "Evidence-grounded release readiness reviews for Jira Fix Versions.", keywords `["release-readiness", "evidence-audit", "rollback", "jira"]` (43 chars).
- **rovo:mcp shape (lint-clean):** max ONE module per app; `name` ≤30 chars; `tools` = plain string list of action keys (each ≤64 chars, max 50).
  ```yaml
  rovo:mcp:
    - key: shipgate-mcp
      name: ShipGate MCP
      tools:
        - check-release-gate
        - start-release-audit
        - get-audit-report
        - llm-smoke-test
  ```
  The 4 tools wired here are the existing actions (shape stand-in). At real deploy time (SHIP-30) the list should be the canonical 4 — `get_audit_report`, `check_release_gate`, `inspect_evidence_item`, `validate_remediation_action` — once the inspect/validate actions exist.
- **MCP endpoint URL pattern CONFIRMED** (was an unverified Gemini claim): `https://mcp.atlassian.com/forge/<app-uuid>` — an independent Codegeist entry ("Decided") documents `claude mcp add --transport http decided https://mcp.atlassian.com/forge/<uuid>`. Ours: `https://mcp.atlassian.com/forge/20d4b033-9e39-4b73-a8ad-24aceae3d5eb`.
- **MCP tools must be ENABLED in admin.atlassian.com → Connected apps → app → Details → TOOLS → Enable tools** (per the Decided README) — a site-admin step for test 5. **DONE Nov 28: enabled on BOTH installations (Jira + Confluence) — the toggle is per product installation. Before: "Expose tools to MCP-compatible apps — Disabled" on both; after: "Enabled" on both, verified live. Details page also confirms Version 2.4.0 (Up to date), RUNS ON ATLASSIAN, installed Nov 28 by Omkar, Development environment.**
- **Test 5 procedure (verified Nov 28 from three independent Codegeist entries — Decided, Precedent, Proof of Done):** after the second deploy + the admin Enable-tools step, run on de-lab `claude mcp add --transport http shipgate https://mcp.atlassian.com/forge/20d4b033-9e39-4b73-a8ad-24aceae3d5eb`, then in Claude Code run `/mcp` → `shipgate` → Authenticate → choose the site (interactive Atlassian-account OAuth, no API token). Pass = the server connects and lists the 4 tools; call `check-release-gate` with fixVersion `v0.1-spike` and expect the UNKNOWN stub verdict. (Decided's README also says "Rovo must be enabled on the site for the agent and MCP tools" — test 5 may itself be Rovo-gated; verify live at run time.) **Status Nov 28: Enable-tools DONE; endpoint PROBED — raw MCP initialize POST returns HTTP 401 `{"error":"invalid_token"}` with `WWW-Authenticate: Bearer resource_metadata="https://mcp.atlassian.com/.well-known/oauth-protected-resource/forge/20d4b033-..."`, i.e. the endpoint exists and is a proper OAuth-protected MCP server; the tool listing still needs an authenticated client. Claude Code is NOT installed on de-lab (`claude: command not found`, no ~/.config/claude) — Omkar picked VS Code instead (no Claude subscription). VS Code 1.148.0 + Copilot 1.0.114: server "Shipgate" connected — log shows resource-metadata discovery → auth.atlassian.com authorization-server metadata → initialize → "Discovered 4 tools" (20:04:26 EST; the `Waiting for server to respond to initialize` lines repeating ~5s apart are the handshake while auth completed, not an error). Connect half PASSED; **call PASSED Nov 28 20:25 EST — Copilot returned the UNKNOWN stub verdict for v0.1-spike ("Spike stub — evidence ledger not built yet", no blockers). TEST 5 PASSED.** (Detour on the way: Copilot first refused with "blocked by the managed policy"; Policy Diagnostics showed no actual policy — 0 keys, gate inactive, enforcement not enforced — only a 404 on the managed_settings fetch, so the runtime failed closed; cleared by GitHub sign-out/sign-in in VS Code (fresh policy fetch, confirmed Nov 28 20:32).)
- **Rovo must be activated on the site for agent/MCP tools to be usable** (tutorial prerequisite) — **CORRECTED Nov 28: this does NOT hold for the MCP tools. Test 5 passed with Rovo Chat still absent — the rovo:mcp endpoint + tools work without Rovo. Only the Rovo agent itself (test 3) and skill observation (test 4) are Rovo-gated.**
- **Lint round for this validation (Nov 28):** round 1 — 9 errors (tools-as-objects ×7 + description >100 chars + a cascade "must be string"); round 2 — 7 issues (allowed-tools mismatch ×3 + undocumented-tool warnings ×3 + keywords total >50 chars); round 3 — 3 errors (allowed-tools must be space-delimited string); round 4 — clean.

## 11. Rovo Chat not surfacing — what we know (Nov 28)

- Rovo is a Free entitlement on the org, admin Rovo Access says "Rovo features are available for all apps" and none blocked; Beta/Web features ON; 25 credits/month included in Jira + Confluence; 0 credits used, 0 agents, "no users with AI enabled". No enable/activate control exists anywhere checked (admin Rovo Access/Settings/Overview/Agents, Jira AI & agents). Rovo Chat does not appear in Jira or Confluence; `/rovo` is a dead link.
- Atlassian's "How to enable Rovo" doc (verified Nov 28): Rovo is automatically on for Standard/Premium/Enterprise, BUT "to fully enable Rovo for your users, AI-powered LLM features must be enabled on each site". Rovo Chat + Rovo Agents are ONLY accessible when the centralized AI toggle is on. Admins cannot toggle individual Rovo apps (Search/Chat/Agents/Studio) — one centralized AI-powered-LLM-features toggle covers all apps. Path per the doc: Atlassian Administration → Rovo → Rovo access. (The browser visited that page Nov 28 and found no toggle — the toggle may live on a distinct AI settings page, or be unavailable for this org; a follow-up check should look specifically for the AI toggle, not re-cover the Rovo pages.)
- Community flag (unconfirmed): the org admin should use a verified business email domain — his admin email is gmail.com (unverified domain), which may block AI features. Not verified as the cause.
- Note: "For Sandbox environments, you must manually enable it" — this is a dev site, not a sandbox; do not treat it as one.
- If the AI toggle cannot be found or turned on, the fallback is the Console test buttons (tests 6–9 without Rovo) — the no-Rovo demo path stands.
- **Nov 28 evening — exhaustive check: the centralized AI toggle DOES NOT EXIST in the current admin UI.** Checked: AI and Rovo Overview/Trends/Access/Agents/Settings, Apps → Platform experiences + Atlassian apps, Security → Data contribution, Sites → site settings, Jira + Confluence admin, admin search for "Atlassian Intelligence"/"AI"/"Rovo Chat". Old direct URLs (/settings/atlassian-intelligence, /settings/ai, /settings/ai-powered-features, /rovo-chat-protection) all 404 — the settings page was removed/renamed. Rovo Access is blocklist-only (7 apps, all Not blocked). **Org has NO verified domain** (Directory → Domains: "Verify your company domain"; admin is gmail.com). **One untried switch:** site "Beta features" toggle in Apps → Platform experiences is OFF (left untouched — it is NOT the AI toggle; it enables all beta features on the site, and "AI for dashboards" needs it). Rovo Chat still absent; ShipGate Reviewer not listed anywhere (admin Agents: 0 agents). Nov 28 evening: Omkar accepted the EAP terms and the toggle was turned ON (confirmation "Beta features enabled for site", verified green/checked; no payment requested). Rovo Chat STILL absent in Jira after ~3 min + fresh reloads (no sparkle/AI icon; /jira/rovo-chat 404s) — may be propagation delay, or the Beta toggle was never the Rovo switch. "AI for dashboards" still OFF, untouched. ShipGate Reviewer not listed anywhere (admin Agents: 0 agents).
- **Admin entitlement check (Nov 28, read-only, 2 min): Rovo is NOT listed as an app at all** — Apps > Atlassian apps shows 9 apps, search "Rovo" = 0 results; site Connected apps > Installed = "No apps connected" for Rovo; NO provisioning/pending label anywhere. Rovo exists only as an admin capability (AI and Rovo section, all usage "--", 0 agents). No per-user Rovo access exists (his Apps tab: 7 products, no Rovo row); Rovo Access is a blocklist (0 items). **The 24h-provisioning claim is unsupported by any visible evidence** — the wait is a hope, not admin-confirmed; re-check tomorrow, and Atlassian Support remains the other route. **Atlassian MCP server toggle EXISTS and is ON** (Connectors > Atlassian MCP server, found via admin search — not under Rovo settings): "Allow Atlassian supported domains" ON; Permissions Read 17/17, Write 17/17, Search 4/4, Delete 0/1, Manage 0/1, "New toolsets allowed"; Auth: OAuth 2.1 by default, API-token auth OFF, enterprise managed auth OFF. This is Atlassian's own MCP server (not our Forge rovo:mcp endpoint) but its being ON with OAuth 2.1 default matches the test-5 auth flow.
- **PIVOT Nov 28 evening (his instruction): Console-first, do not stall on Rovo.** Beta toggle is Jira UI experiments, not Rovo; Rovo on a new Cloud Developer Bundle site may take up to 24h to provision (Gemini's claim, UNVERIFIED — admin entitlement check running; re-check Rovo Chat tomorrow). Console buttons built from the verified file set (`~/workspace/codegeist-2026/console/`), resolver methods added to src/index.js, vite build clean, lint clean, **deployed v2.1.0 to development + `forge install --upgrade` on Jira AND Confluence (both Up-to-date)**. The one deploy also carried the staged rovo:skill/rovo:mcp modules, so tests 4–5 are live too (test 5 runnable via Claude Code; test 4 still needs Rovo to observe). **Headless install note:** plain `forge install --upgrade` fails with "Prompts can not be meaningfully rendered in non-TTY environments" — use `--non-interactive --confirm-scopes`. Changes committed + pushed Nov 28 20:34 EST (95ac494, "SHIP-7: Console buttons + rovo:skill/rovo:mcp + Teamwork Graph smoke test (v2.1.0-v2.4.0)", 13 files, verified live on GitHub). Next: click the 4 Console buttons on the Release Readiness page and read the results (tests 6, 7, 9 + gate/report).
- **Console-button path cost (verified Nov 28 by inspecting the package + a live vite build on de-lab):** REQUIRES a bundler — no importmap shortcut exists. `@forge/bridge` 7.4.0 ships CommonJS only (`out/index.js` is `"use strict"` + `require("tslib")`, 20 `require()` calls, 0 ESM import/export; no `module` field, no ESM bundle). A plain static HTML file cannot import it. **The vite path is verified buildable:** a scratch project in `/tmp/console-probe` (vite latest + `@forge/bridge@7.4.0`, one button calling `invoke("getText", ...)`) built clean in 112ms — 140 modules, dist ~100K (index.html 0.19 kB + index-*.js 64 kB + iframe-resizer-*.js 29 kB), no errors, no polyfills. Recipe for the real build: `static/console/` gets its own package.json (vite + @forge/bridge), index.html + src/main.js; build output to `static/console/build/` (vite outDir; the Forge resource already points there); deploy flow gains `npm run build` in static/console before `forge deploy`. **Full spike file set written + build-verified Nov 28** in `~/workspace/codegeist-2026/console/` (package.json pinned vite 8.4.0 + bridge 7.4.0, vite.config.js with `base: './'` + outDir `build`, index.html with Fix Version input + 4 buttons, src/main.js wiring invoke() to 4 resolver methods, resolver-snippet.js with the 4 `resolver.define` lines for src/index.js passing `req.payload` through to the existing stub handlers). Verified in scratch `/tmp/console-build` on de-lab: 141 modules, 124ms, build/ contains index.html (0.95 kB) + index-*.js (65 kB) + iframe-resizer (29 kB); built asset URL is RELATIVE (`assets/index-*.js`), so it resolves inside the Jira iframe; snippet parses (node --check). Build verified only — `invoke()` inside the live Jira iframe is untested until the real deploy. To place: copy `console/` contents into `~/projects/shipgate/static/console/`, add the snippet lines to src/index.js, `npm install` + `npm run build` in static/console, then `forge deploy` + `forge install --upgrade`. Budget it as a real small build, not a 5-minute tweak. The real Console (SHIP-27, Sprint 3) needs this anyway. (Probe dir on de-lab: `/tmp/console-probe`; bridge probe: `/tmp/bridge-probe`.)
