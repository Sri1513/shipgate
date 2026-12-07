# ShipGate — Merged Final Plan (three-way comparison)

**Date:** Nov 25, 2026 · **Deadline:** Dec 22, 2026, 12:00 PM PT (27 days) · **Thread:** Codegeist 2026 contest
**Sources merged:** (1) Omkar's ideas from the Nov 25 voice call + his spec message, (2) Friday's architecture doc (`architecture.md`), (3) Gemini's answer (`You_have_the_instructions_in_the_attached_file.md` + `gemini-code-1795620085569.txt`).

## What the two uploaded files are
- **`You_have_the_instructions_in_the_attached_file.md`** — Gemini's full answer to the single copy-paste instructions doc: the complete ShipGate spec (guideline map, 6 problems, architecture, 6 research patterns, 27-day build order). This is the same content Omkar pasted as the spec message earlier.
- **`gemini-code-1795620085569.txt`** — only the ASCII Stage 1–5 data-flow diagram. It is a duplicate of the diagram already inside the .md. **Nothing new in it.**

## Verdict on Gemini's research citations
- **Verified live (Nov 25):** arXiv:2609.08943 — "Evaluating and Improving Evidence-Grounded Fact-Checking in LLMs via Multi-Round Evidence Ablation" (Deng et al., Sep 8, 2026) ✓ · GroundLM 2026, ACL Anthology 2026.groundlm-1.54 — "Groundedness Is Not Truth: Evidence-Chain Forensics for Retrieval-Augmented Generation" (Vinayaka, Oct 29, 2026) ✓
- **Verified live (Nov 25, evening — all 4 remaining groups check out, so all 6 citations are now cleared for the Devpost write-up):**
  - Lokin V, Thara L, Mohanapriya D, "Agentic RAG Document Intelligence Assistant", IJSRSET 13(6):50–62, accepted Nov 1 / published Nov 12, 2026, doi:10.32628/IJSRSET265414 ✓ — https://ijsrset.com/home/article/view/IJSRSET265414. **Caveat:** it is a reproducible integration spec / evaluation protocol, not a results paper — baselines, ablations and citation checks are explicitly "planned; no unmeasured outcome is reported". Cite it only for the bounded-rewrite (3 searches) + abstention design, never for measured results.
  - Wesley Shu, "Boundary-State Control for Tool-Using Language-Model Agents: Commit-Time Consistency under State Drift", arXiv:2609.37475, Sep 26, 2026 ✓ — https://arxiv.org/abs/2609.37475. BSC-R binds a single-use commit authorization to the exact action + authorization-state projection; AgentDojo numbers match Gemini's use. **Caveat (the paper's own):** it is a scoped mechanism, not a universal safety claim — on the broader CONTINUITY suite it has a 25% invalid-effect commit rate vs 0% for CONTINUITY. Do not overclaim it in Devpost.
  - Taskade, "LLM Wiki Explained (2026): Karpathy, Google OKF, and RAG", Nov 13, 2026 ✓ — https://www.taskade.com/blog/llm-wiki-explained. Karpathy gist Apr 4, 2026; Google OKF v0.1 Jun 12, 2026; OKF v0.2 Jul 24, 2026 (adds sources / verified / stale_after / status fields) — all match Gemini's dates. Corroborated by Taskade's companion OKF explainer and an independent OKF intro (bil.arikan.ca).
  - TechnoLynx, "LLM Release Readiness: Making Model Sign-Off Defensible", Nov 1, 2026 ✓ — https://www.technolynx.com/post/gating-llm-releases-inventory-evidence-and-sign-off/. Five parts (inventory entry, pre-set thresholds, named approver, conditions, tamper-evident audit trail) match Gemini's use.
  - Dominion Nicholas & Bhargav Sharma, "Future of Release Management (Firmware/Software Delivery) in the Era of Generative AI", Preprints.org, Feb 17, 2026, manuscript 202602.1974 ✓ — https://www.preprints.org/manuscript/202602.1974. **Caveat:** preprint, explicitly not peer-reviewed; a conceptual framework, not measured results.
  - Harsh Patel et al., "A State-of-the-practice Release-readiness Checklist for Generative AI-based Software Products: A Gray Literature Survey", IEEE Software 42(1):74–83, 2025, doi:10.1109/MS.2024.3440190; preprint arXiv:2403.18958 ✓ — https://arxiv.org/pdf/2403.18958. Grey-literature review of 65 sources across 44 orgs; 31 release challenges; checklist behind ShipGate's CONDITIONAL schema and the two built-in Policy Packs.
  - Bonus (cited inside the arXiv:2609.37475 line, also verified): Igor Santos-Grueiro, "Temporary Authority, Permanent Effects: Commit-Time Authorization for LLM Agents", arXiv:2607.10487, Jul 11, 2026 (v2 Oct 31, 2026) ✓ — https://arxiv.org/abs/2607.10487. 54-task matrix: 262/270 runs reach the visible result, only 55/270 authorized completions. This is the direct precedent for ShipGate's single-use `commit_token`.

## Where all three agree (locked)
- Product: release-readiness reviewer as a Rovo agent over a Jira Fix Version + Confluence docs; cited checklist; never invents evidence.
- Track: Software Teams. Bonuses: Best Agents (`rovo:agent`) + Best MCP (`rovo:mcp`).
- One release, one story for the demo (under 5 min); install link + setup instructions + YouTube video.
- Full-scale vision, no "one person can build it" limit.

## Where Gemini's spec beats Friday's doc (adopted)
- **100% Forge-only with `@forge/llm`** — this kills Friday's doc's external Gemini API synthesis. P0 invariant #1 forbids external LLM keys. Cost question moves to @forge/llm billing (verify at spike).
- **5-layer mechanical enforcement** (Friday's doc had 4 layers, no drift invalidation, no ablation).
- **4-state taxonomy** — READY / BLOCKED / CONDITIONAL / UNKNOWN. Friday's doc had 3 states; waivers were just "recorded", not time-boxed with approver + control + expiry + nightly expiry job.
- **Commit-time authorization** — single-use `commit_token` bound to `bundle_sha256` for all write-backs (defeats prompt injection in Jira comments/Confluence pages). Friday's doc had plain write-back.
- **Forge SQL immutable ledger** with SHA-256 bundle hashes (Friday's doc used KVS snapshots).
- **Drift invalidation** — triggers flip cited items to `STALE` on late edits (Friday's doc had none).
- **Ablation regression suite** — strip the rollback script, verdict must flip (Friday's doc had none).
- **Teamwork Graph `customQuery` as core**, not a stretch goal.
- **Marketplace bonus attempted** (Friday's doc said explicitly out of scope) — submit ≥10 days early; verify Devpost wording on "pending review" vs "approved".
- **Concrete demo data** — Payments API v2.4.0, 15 issues, 3 Confluence pages, 3 planted hazards (PAY-418 stale QA, PAY-412 missing rollback, PAY-420 unverified waiver). Better than Friday's generic SHIP/14-issue demo.

## Where Friday's doc still contributes (kept)
- **Rovo is paid-only** — judges on a clean free site may not have Rovo. The app must be demonstrable without it (Console + macro + panel + MCP), and the README must say which site plan to use. Gemini's doc never mentions this.
- **`app.rovo` metadata required from Jan 5, 2027** — add it from day one.
- **Pin Forge CLI / `@forge/api` versions** at the start; do not upgrade mid-build.
- **"The app never approves a release"** — it recommends; a human makes the go/no-go call. Keep as the headline honesty rule.
- **Cut-list discipline** if time runs short — but the cut order changes now: cut macro/byline/issuePanel first; never cut the evidence actions, the verifier, the UNKNOWN state, or the demo video.

## Gemini's errors and gaps (fixed in this merge)
1. **Tool name inconsistency:** the MCP example says `get_release_readiness_verdict`, the architecture table says `check_release_gate`. **Canonical: `check_release_gate`.** MCP exposes 4 read-only tools (Nov 28 Live upgrade added the 4th): `get_audit_report`, `check_release_gate`, `inspect_evidence_item`, `validate_remediation_action` (verdict-only — clears a live rollback/hotfix proposal against the active Release Manifest, executes nothing).
2. **Missing skill:** Phase 2 Days 11–12 lists only 2 SKILL.md files; the architecture lists 3. **All three must be authored:** `release-evidence-audit`, `migration-and-runbook-check`, `exception-and-signoff-gate`.
3. **Table-name drift:** Gemini's storage section names tables `release_audits`, `checklist_claims`, `conditional_waivers`, `policy_packs`; the spec schema says `audits`, `gate_results`, `waivers`. **Canonical schema:** `audits`, `evidence_items`, `gate_results`, `waivers`, `commit_tokens`; policy packs live in KVS.
4. **"42 issues in <45s" vs seeded 15 issues** — not a contradiction (42 is the full-scale claim, 15 is the demo seed). Noted, not a fix.
5. **"Forge LLMs have zero free usage allowance"** — verify at spike (already in the spike checklist).
6. **Forge Realtime for progress streaming** — verify availability at spike.
7. **Research citations** — all 6 verified live Nov 25 (evening check; see "Verdict on Gemini's research citations" above). Cleared for the Devpost write-up, with the caveats noted there: Lokin is a spec, not results; BSC-R is scoped (25% residual on the broader suite); Nicholas & Sharma is an unreviewed preprint.
8. **Marketplace "pending review vs approved"** — still open; verify the exact Devpost rule before submitting the ticket.

## Merged final architecture (canonical)
- **Name:** ShipGate. **Pipeline (5 stages):** deterministic crawler + `[E#]` evidence registry (Async consumer, `asUser()`, depth ≤2, ≤150 issues, ≤25 pages) → deterministic rule engine (zero LLM) → scoped `@forge/llm` (Haiku extraction, Sonnet synthesis, Opus opt-in Deep Compliance; strict JSON with `evidence_ids[]` + `verbatim_quote`) → fail-closed forensic verifier (ID check, exact-quote check, mechanical override, staleness, P0 ablation) → surfaces + commit-time write-back.
- **Taxonomy:** READY | BLOCKED | CONDITIONAL | UNKNOWN. **Storage:** Forge SQL ledger + KVS policy packs (Standard Cloud Service, GenAI/LLM Feature Release). **Surfaces:** Rovo Chat, `jira:projectPage` console (Forensic Trace drawer, waiver modal, 1-click seeder), `jira:issuePanel`, `confluence:macro` + byline badge, `rovo:mcp`.
- **Repo:** new public repo `Sri1513/shipgate` (pending his confirmation). **Branch:** `friday/phase1-platform-spike`. **Build order:** the spec's 4 phases, Nov 25–Dec 22 (spike → LLM+verifier → Graph/MCP/UI/write-back → Marketplace + clean-site QA + video).
- **Superseded:** Friday's `architecture.md` §3.3 (Gemini API synthesis) and §1 #8 (Marketplace out of scope) are replaced by this plan. The rest of that doc stands as supporting detail.

## Still blocked before the first commit (from the spike checklist)
1. Forge CLI installed + logged in? `node --version`?
2. Dev Atlassian Cloud site URL (Jira + Confluence + Rovo, admin access)?
3. Rovo / Teamwork Graph enabled on that site?
4. Confirm repo home `Sri1513/shipgate` (public) — who creates it?
5. Forge LLM billing / credits on file?
6. Confirm branch `friday/phase1-platform-spike`, nothing to `main` without his review.

## Nov 26 update — Gemini verification round (folded in, plan still locked)

Gemini checked the remaining open items against live Atlassian + Devpost docs (Nov 26, 26 days left). Nothing in the architecture changes; these are confirmations + two gotchas.

**Confirmed:**
- **Marketplace bonus:** "submitted for review" qualifies. Devpost rules: projects "must be published to the Marketplace or submitted for listing. Provide either the link to the listing or link to the Marketplace review ticket." Submit ≥10 days early anyway.
- **`app.rovo` metadata:** confirmed — from Jan 5, 2027 (the day judging begins), apps declaring `rovo:mcp` must define `app.rovo` metadata or deployments are blocked. Add on Day 1.
- **@forge/llm billing:** no free quota, Codegeist provides zero LLM credits. All tokens bill to the Forge developer account. Rates (per 1M input/output tokens): `claude-haiku-5-5` $0.50/$2.50, `claude-sonnet-5-5` $2/$10, `claude-opus-5-5` $4/$20. **Canonical model IDs are now the 5-5 family** — avoid older 4.5/4.6 IDs (50–100% more per token).
- **Rovo plans:** Jira/Confluence Free plans do NOT include Rovo credits; Rovo is on Standard/Premium/Enterprise. The no-Rovo path (Console + Macro + `rovo:mcp`) stands as the insurance policy.
- **Forge Realtime:** GA since Jun 30, 2026, capped at 50 ops/sec per installation.

**Gotcha #1 — Realtime + Async Events:** default `publish()` (non-global channels) is NOT supported inside Async Events or webtriggers. So the `audit-orchestrator-consumer` cannot push progress that way. **Decision: Phase 1–2 use simple 2-second polling of `audits.status` in Forge SQL; Phase 3 upgrades to `publishGlobal()` + signed `realtimeToken` (subscribe-only tokens to the frontend, publish rights to the backend).** Polling first keeps the spike clean.

**Gotcha #2 — LLM budget circuit-breaker (bake into Stage 3 from Day 1):** (a) default to `claude-haiku-5-5` + `claude-sonnet-5-5`; (b) cache-first check on `bundle_sha256` — repeated clicks / judge retries return the stored Forge SQL audit at $0 LLM cost; (c) cap max LLM calls per audit; (d) disable automatic Async Event retries on LLM billing/schema errors so a bug can't spin in a retry loop.

**Still open for him (the 5 unblock items):** Node + Forge CLI versions (16.0.0 installed Nov 26, pinned) + `forge login` — DONE 2026-11-26 via env vars (token expires Dec 3, 2026); dev site URL — DONE 2026-11-26: https://sriomkar.atlassian.net (verified live; Rovo/Teamwork Graph status still to check); confirm `Sri1513/shipgate` (public) + branch `friday/phase1-platform-spike` — DONE Nov 26 (branch cut on de-lab, deploy key verified port 22); **build mode (his call Nov 26): Omkar drives the build himself — Friday gives him the steps; tracker is Jira project 'ShipGate' on sriomkar.atlassian.net (created Nov 26: key SHIP, https://sriomkar.atlassian.net/browse/SHIP, 5 epics + 9 Phase 1 tasks)**; confirm Forge LLM billing enabled now; gotchas #1 + #2 added to the spike checklist (done — see phase1-spike-checklist.md §7).

## Nov 26 update — environment decisions (his calls)

- **Dev site:** Atlassian's free developer site (`<name>.atlassian.net`) — **no domain of his needed**, nothing to do with sriomkar.com. "Work site" meant a company/employer Atlassian site, which he doesn't have. **CREATED 2026-11-26: https://sriomkar.atlassian.net (verified live — real Jira site).**
- **Budget: $10 total.** Rovo is HELD until the app is live and being presented to judges — the $10 is spent then, so the Rovo agent + MCP bonus can be checked working. Dev path is no-Rovo (Console + Macro + `rovo:mcp` + shared actions). Risk flagged: the Rovo Chat path itself stays untested until the demo window; mitigated because the agent calls the same shared actions already tested via other surfaces.
- **de-lab is the dev machine and it can handle it.** Checked live Nov 26 via Tailscale tunnel proxy (SSH route: socat PROXY, port 3130, auth from `$https_proxy`; direct port-22 egress is blocked). Installed: Node v22.23.5, npm 10.9.9, Forge CLI 16.0.0 (upgraded Nov 26 from 14.2.0 — pinned, no mid-build upgrades), git 2.52.0, 8 cores, 6.3 GiB RAM free, 28 GiB disk free, uptime 12 days. **`forge login` DONE 2026-11-26** via API token `forge-cli-de-lab` + env vars (`FORGE_EMAIL`/`FORGE_API_TOKEN` in `~/.forge-env` on de-lab, 600 perms). Token expires Dec 3, 2026 — fresh token needed after that. (Device flow blocked headless: no TTY + no keychain/libsecret on de-lab.)
- **GitHub repo: creation via the connector FAILED** (403 "Resource not accessible by integration" — the Muse GitHub App can't create repos). He creates `Sri1513/shipgate` (public) himself at github.com/new (30 seconds), or Friday drives his browser to do it.
- **Devpost:** he creates the account; Friday prepares all the necessities (project details) first.
- **Forge LLM billing (item 5):** unanswered — still open. The $10 budget covers it; a payment method is still needed before any `@forge/llm` call can bill.
- **Deferred by his call:** Marketplace vendor account — after the environment is set up. YouTube — after the product is built. MCP client — wait.

## Nov 28 update — ShipGate Live upgrade (Invention B, Omkar + Gemini)

ShipGate becomes **ShipGate Live**: a closed-loop release reliability system. Nothing locked is removed — the 5-layer fail-closed Pre-Deploy core, the Forge-only invariant, and the Dec 22 deadline all stand. Phase 1–2 stay focused on the Pre-Deploy spine + verifier + seeder; Loops 2 + 3 land in Phase 3 (Dec 9–15).

- **Loop 1 — Pre-Deploy Gate (unchanged):** the locked 5-stage pipeline, READY / BLOCKED / CONDITIONAL / UNKNOWN.
- **Loop 2 — Real-Time Post-Deploy Rollback Governor (`src/governor/`):** once an audit ships it enters Live Soak Mode. A Forge webtrigger ingests alert/canary payloads (webtrigger ingest was already deferred to Phase 3 in the spike checklist — consistent), plus a 1-click **"Simulate Live Production Spike"** button in the Console so judges can test incident response with no external monitoring. `reversibilityEngine.ts` classifies SAFE_TO_ROLLBACK vs ROLL_FORWARD_ONLY from the stored `[E#]` manifest (e.g. PAY-412's irreversible DB migration blocks binary rollback, surfaces the Confluence kill-switch, drafts a pre-linked JSM incident); typed admissible-action rules block destructive shortcuts (queue flushes, unscoped restarts, traffic drops); LLM-free Dual-Gate Soak Check (error recovery + sustained post-fix check) before marking the release healthy.
- **Loop 3 — Self-Evolving Rule Engine (`src/evolution/`):** versioned declarative rules in Forge SQL (`custom_rules`), two engines (deterministic DSL, zero LLM; scoped semantic via `@forge/llm` + Forensic Verifier). Rule Studio UI tab in the Console for runtime rule creation (no redeploy). "Learn From Incident" on a JSM incident / Confluence postmortem: `@forge/llm` drafts a candidate rule citing the postmortem `[E#]`, replays it in SHADOW mode against stored audit bundles, tracks true/false positives (precision), promotes to ACTIVE_BLOCKING only on human Commit-Time approval (`commit_token`); a high false-positive rate auto-demotes it back to SHADOW.
- **New Forge SQL tables:** `deploy_soak_events` (soak_id, audit_id, fix_version, state [SOAKING | SPIKE_DETECTED | ROLLBACK_BLOCKED | MITIGATING | VERIFIED_HEALTHY], reversibility_verdict, telemetry_json, dual_gate_pass_count, updated_at), `custom_rules` (rule_id, phase [PRE_DEPLOY | POST_DEPLOY], engine [DETERMINISTIC_DSL | SEMANTIC_LLM], lifecycle_state [DRAFT | SHADOW | ACTIVE_BLOCKING | DEPRECATED], rule_spec_json, origin_incident_ari, true_positives, false_positives, created_by, promoted_by).
- **MCP tools: 3 → 4.** Added `validate_remediation_action` — external coding/SRE agents (Claude Code / Cursor / Rovo Dev) must clear a live rollback/hotfix proposal against the active Release Manifest. Still read-only in effect: it returns a verdict, executes nothing.
- **Demo climax (updated):** keep the exact Payments API v2.4.0 storyboard (PAY-418, PAY-412, PAY-420); reserve the final 45 seconds to click "Simulate Live Production Spike" → ShipGate blocks the unsafe rollback (PAY-412 DB migration), surfaces the kill-switch → click "Learn From Incident" → auto-drafts + replays a new SHADOW pre-deploy guardrail.
- **Cut-list update:** if Phase 3 gets tight, cut Confluence byline / issuePanel first; never cut the Pre-Deploy spine, the verifier, the UNKNOWN state, or the demo video.
- **Site URL correction (Friday):** Gemini's doc wrote the site as `https://sriomkard.atlassian.net` — WRONG (extra 'd'). The verified live site is `https://sriomkar.atlassian.net`. Use the verified URL for install; the other one does not exist.
- **Standard trial note:** the Live upgrade does NOT force the Standard decision — JSM is in the free dev bundle too (1 agent), so Loop 3's JSM incidents work on Free as well. The trial keep/revert call is still his, still open.
- **Env versions (already pinned, nothing to append):** Node v22.23.5, Forge CLI 16.0.0.
- **Citations — verified live by Friday Nov 28 (all 6 real; 3 caveats):** OpsHarness arXiv:2608.25661 ✓ (59.0% top-1, +63.4% vs bare agent, 4.02× vs RCA agents, dual-gate verification — numbers match); PILOT arXiv:2608.18637 ✓ real, BUT it is a Taobao recommendation-experiments paper, not DevOps — cite only its Memory Curator / confidence-lifecycle mechanism, not a DevOps result; Knsight EMNLP 2026 Industry Track ✓ (ACL Anthology 2026.emnlp-industry.10, pp. 145–171; reviewer-gated, read-only diagnosis); Incident-Arena arXiv:2610.00648 ✓ (R2Act 39.5–62.0% invalid-recovery stat confirmed in its text; LLM-free dual-gate verifier confirmed); Developer Delegation Study arXiv:2611.10058 ✓ (203 devs; bounded/observable/reversible — the doc's "exact failure points" wording is Gemini's gloss, not the paper's); Adaptive DevOps RAG arXiv:2606.05658 ✓ (2–6× reflection latency confirmed; the 91.7% citation-accuracy figure NOT found in the paper — do not use that number until checked). The 55.8–67.8% overstep range is also unverified — do not use until checked.

## Nov 28 update — Operating plan: Jira + Confluence + stress targets (Gemini draft, Friday reality-check)

Omkar asked for the full professional setup: Confluence end-to-end docs, Jira like a real team, git CI/CD, and learning by doing it himself. Gemini drafted the operating plan; Friday checked it against the real state and merged it with corrections.

**Working sprint windows (re-planned from the real Nov 28 start — the Nov 25 phase dates above assumed work started Nov 25; the scaffold still hasn't been pushed, so the honest start is today):**
- Sprint 1 Nov 28–Dec 3, fix version **v0.1-spike** (release Dec 3): spike + SQL migrations + crawler + rules + seeder.
- Sprint 2 Dec 4–10, **v0.5-predeploy-core** (Dec 10): @forge/llm + verifier + skills + first dogfooding audit.
- Sprint 3 Dec 11–17, **v0.9-live-governor** (Dec 17): Teamwork Graph + Console + write-back + drift + Loops 2–3 + MCP + Marketplace ticket (target **Dec 12**) + DEJI live stress test.
- Sprint 4 Dec 18–22, **v1.0-codegeist-ga** (Dec 22): 20-case suite, clean-site install, video, Devpost submit by 6:00 AM PT Dec 22.

**Corrections to Gemini's draft (plain):**
- **SHIP already exists — do not create it again.** It is team-managed Scrum (created Nov 26); there is no company-managed switch for an existing project, and team-managed still has Epics, Sprints, and Releases. Keep it.
- **Gemini's SHIP-1..26 numbering collides with the existing tracker (SHIP-1..16 already mean other things).** Not used. The existing items stay; the 22 genuinely new items were added as SHIP-17+ under the existing phase epics. Gemini's 6 component epics were not created either — the 5 phase epics already group the same work by sprint.
- **Confluence key stays SHIP, not SGENG.** One key for Jira + Confluence, links automatically. Gemini's SGENG adds a second key with no benefit.
- **UI terms:** the current Jira UI calls Projects "Spaces" and Issues "Work items". The REST API still says project/issue — both refer to the same things.
- **"15-minute setup" is optimistic.** The Confluence tree is 5 folders + 13 pages of pasting — plan an hour, not 15 minutes.

**Three stress-test targets (adopted):**
1. **Dogfooding (SHIP itself):** run ShipGate on its own v0.5, v0.9, and v1.0 releases. Real friction, real learning.
2. **Chaos benchmark (Payments API v2.4.0 seeder):** 15 Jira items + 3 Confluence pages + 6 planted failure modes (stale QA, missing rollback, Slack waiver, cross-service block, stub runbook, prompt-injection comment) + 1-click spike. Re-run after every major commit in Sprints 2–4.
3. **Live production repo (de-job-intelligence):** Sprint 3 wires GitHub Actions on Sri1513/de-job-intelligence to push a signed CI/CD attestation into ShipGate's webtrigger. **Needs Omkar's review before touching de-job-intelligence CI** — it is a live system, not a demo.

**QA gate:** the Master 20-Case Stress-Test & Adversarial Suite (T01–T20, in `confluence-pages.md`) must be green before v1.0 ships.

**Unverified Gemini platform claims — the spike must verify, do not assert:** Forge SQL "5s SELECT / 10s INSERT limits"; the MCP endpoint URL pattern `mcp.atlassian.com/forge/<app-uuid>`. Record the real values in the spike.

**Confluence build guide:** `~/workspace/codegeist-2026/confluence-pages.md` (full tree: Space Home, Charter + Decision Log, RFC-001..004, Sprint 1–4 logs, 20-case suite, demo script, runbook, Marketplace compliance).

## Open ideas (not decided — from the Nov 28 voice call)

1. **Seed the Loop 3 rule engine from public incident write-ups/postmortems**, not only his own incidents, so it works for other teams sooner. Needs a source list and a licensing check on reuse before it becomes a task.
2. **Bring de-job-intelligence into Jira/Confluence** (tasks + docs) so ShipGate's rules can cover its deployments too. The Sprint 3 webhook test (SHIP-32) is the first step toward this.

## Nov 30 — Stage 1 patch (SHIP-18 follow-up) + asApp decision (locked)

Gemini reviewed the Stage 1 deep-dive notes and found 4 gaps; Friday verified
each against the code. Three were real and are patched (deployed v3.6.0, Nov 30):

1. **raw_excerpt (migration v002):** `evidence_items` now stores the full normalized
   chunk text (TEXT, cap 6000 chars) alongside the 500-char summary. The Stage 4
   quote check, Stage 2 rules, Forensic Trace drawer and `inspect_evidence_item`
   read the excerpt, so a quote past char 500 is checkable.
2. **Expanded Jira fields:** `assignee, priority, labels, components, fixVersions,
   updated` now ride in the item `content` (hashed) for the in-consumer Stage 2
   rules. QA timestamps (`qa_verified_at` / `last_commit_at`, PAY-418) are NOT
   standard Jira fields — the SHIP-20 seeder sets the convention (dated lines in
   the description) and the rules parse them there.
3. **HTML entities decoded in `htmlToText()`** (`&amp;`, `&ndash;`, `&lt;`, …) so the
   LLM's `&` matches stored text in Stage 4. **Remotelinks:** the crawler now reads
   `GET /rest/api/3/issue/{key}/remotelink` for level-1 issues and merges explicitly
   linked Confluence pages (by-id CQL search) after the space results, deduped.
   Best-effort: a failed remotelink/id-search logs and continues.

**asApp() decision — LOCKED Nov 30:** the consumer keeps `api.asApp()` for crawling
(Sprint 1–2 speed; on the dev site there is one user, the admin, so it changes
nothing today). Before stress test T15 / Marketplace review, add a read-time
permission gate (`authorize()` API) in `get_audit_report` / UI resolvers that
redacts evidence items the viewing user lacks permission to see and shows the
Partial Visibility Notice. The offline-impersonation alternative
(`api.asUser(accountId)` + `allowImpersonation: true`) is NOT chosen — the
read-time gate is simpler on the current Forge version. Note: there is no
"P0 Invariant #3 (Zero Privilege Escalation)" in this plan — that label was
Gemini's, not ours; the Partial Visibility Notice is the designed mitigation.
