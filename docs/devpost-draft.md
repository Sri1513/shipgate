# Devpost submission draft — ShipGate (Codegeist 2026)

**Status:** DRAFT, prepared Nov 29, 2026. Do NOT create the Devpost project from this yet.
The project page is the final submission — it needs the finished app, a working install
link judges can test, and the demo video. Sprint 1 ends Dec 3; v1.0 lands Dec 22;
submission deadline is **Dec 22, 2026, 12:00 PM PT**. Create the project in Sprint 4
(Dec 18–22) and paste from here, updating the TODOs first.

**Team:** Omkar (Sri Omkar Reddy Dumpa) + Sai Krishna Gottapu — Sai joins on the
submission's team page once he has a Devpost account on imgottapusaikrishna@gmail.com.
There is no teammate-email field on the Devpost registration form.

**Category:** Software Teams. **Bonus prizes aimed at:** Best Agents (`rovo:agent`),
Best App with Atlassian MCP (`rovo:mcp`).

---

## Project name

ShipGate

## Tagline

A release-readiness reviewer that never invents evidence — a cited READY / BLOCKED /
CONDITIONAL / UNKNOWN checklist for every Jira release.

## Description

### Inspiration

Release sign-off today is a vibes check: someone scans a few tickets, remembers a
Slack approval, and ships. When it goes wrong, nobody can say what was actually
checked. ShipGate started from one rule: the app never approves a release, and it
never invents a reassuring summary. If it cannot prove something, it says UNKNOWN.

### What it does

Point ShipGate at a Jira Fix Version and it hands the release owner a cited
checklist: what is ready, what is blocked, who owns the missing piece, and what is
honestly unknown.

- **Stage 1 — bounded crawler:** an async consumer walks the Fix Version's issues
  (depth ≤ 2, ≤ 150 issues, ≤ 25 Confluence pages), chunks docs by heading and
  comment, and stores every item as `[E1…En]` with a SHA-256 hash plus a bundle
  hash in Forge SQL. Verified Nov 29: audit `spike-1795960570475` completed in
  ~2 seconds with 28 evidence items (13 issues, 1 comment, 14 Confluence sections).
- **Stage 2 — deterministic rule engine (zero LLM):** open blockers, missing
  assignees, stale QA, cross-version dependencies, stub runbooks, expired waivers.
- **Stage 3 — scoped `@forge/llm`:** Haiku extraction, Sonnet synthesis, strict JSON
  with `evidence_ids[]` and a verbatim quote for every claim.
- **Stage 4 — fail-closed forensic verifier:** ID check, exact-quote check,
  mechanical override, staleness check, and an ablation regression (strip the
  rollback script and the verdict must flip).
- **Stage 5 — surfaces + commit-time write-back:** Rovo Chat agent, Jira Project
  Page Console, issue panel, Confluence macro, and `rovo:mcp` — all calling the
  same shared Forge actions, so the app works even without Rovo. Write-backs need
  a human-clicked, single-use `commit_token` bound to the bundle hash.
- **ShipGate Live (Loops 2–3, Phase 3):** a post-deploy Rollback Governor that
  blocks unsafe rollbacks during a live incident (e.g. an irreversible DB
  migration means ROLL_FORWARD_ONLY, with the kill-switch surfaced), and a
  self-evolving rule engine that learns new guardrails from incidents — drafted
  from the postmortem, replayed in SHADOW mode, promoted only on human approval.

The demo release is Payments API v2.4.0, with three planted hazards: PAY-418
(stale QA), PAY-412 (missing DB rollback), PAY-420 (an informal "approved in
Slack" waiver). The final 45 seconds simulate a live production spike: ShipGate
blocks the unsafe rollback, surfaces the kill-switch, then learns a new SHADOW
guardrail from the incident.

### How we built it

100% Forge-only — no external servers, no external vector DB, no external LLM keys
("Runs on Atlassian"). Forge SQL ledger (7 tables: audits, evidence_items,
gate_results, waivers, commit_tokens, deploy_soak_events, custom_rules), Forge KVS
policy packs, `@forge/llm` (claude-haiku-5-5 / claude-sonnet-5-5), Teamwork Graph
`customQuery`, `rovo:agent` + `rovo:skill` (3 playbooks) + `rovo:mcp`
(canonical tool: `check_release_gate`; 4 tools total, plus
`validate_remediation_action`). Repo: https://github.com/Sri1513/shipgate
(public). Dev site: https://sriomkar.atlassian.net.

### Challenges we ran into

- Rovo Chat never appeared on the dev site (no enable toggle found; admin shows
  Rovo not listed as an app), so the whole app was built console-first and every
  surface shares the same actions — judges on a free plan can test everything
  without Rovo.
- Atlassian removed `GET /rest/api/3/search` (HTTP 410) mid-build; the crawler
  moved to `POST /rest/api/3/search/jql`. Async consumers have no user context,
  so the crawler reads as the app (`api.asApp()`), and Confluence page bodies
  come via search `expand=body.storage` after per-page GETs 401'd under asApp.
- A Copilot "managed policy" block on the MCP call turned out to be a phantom —
  diagnostics showed no policy at all; a GitHub sign-out/sign-in cleared it.

### Accomplishments that we're proud of

- Spike proven end to end on the live dev site: deploy, install on Jira +
  Confluence, LLM smoke test (Haiku, 41 tokens), Forge SQL round-trip, Teamwork
  Graph returning 25 real issues, drift trigger firing on label edits, and the
  MCP endpoint listing 4 tools and returning the stub verdict through VS Code
  Copilot. PR #1 merged to `main`, CI green.
- SHIP-18 crawler verified complete Nov 29: 28 evidence items, bundle hash set,
  ~2 seconds.

### What we learned

- Verify what is actually served, not what a save confirmation claims; check the
  live repo, the live logs, and the live page before calling anything done.
- A failed policy lookup fails closed — "blocked by policy" can mean "could not
  fetch the policy", not "a policy exists".
- Atlassian's docs examples do not always match the live schema (`title` vs
  `summary` in Teamwork Graph); the live API is the source of truth.

### What's next

Sprint 2 (Dec 4–10): `@forge/llm` + verifier + skills + first dogfood audit.
Sprint 3 (Dec 11–17): Live Governor + rule engine + Marketplace ticket
(target Dec 12). Sprint 4 (Dec 18–22): 20-case QA suite, clean-site install,
demo video, Devpost submit. After the contest, ShipGate goes to the Atlassian
Marketplace as a portfolio showcase either way.

### Built with

Forge, Jira, Confluence, Rovo, Teamwork Graph, Forge SQL, `@forge/llm`
(Claude Haiku 5-5 / Sonnet 5-5), JavaScript, Vite, GitHub Actions.

### Try it out

- TODO (Sprint 4): Forge install link judges can test + setup instructions.
- TODO (Sprint 4): public YouTube demo link (under 5 minutes).
- TODO (Sprint 3): Marketplace listing link or review-ticket link
  ("submitted for review" qualifies per Devpost rules).
- Repo (public now): https://github.com/Sri1513/shipgate

### Honesty notes for the final pass (do not paste these into Devpost)

- Rovo Chat is still absent on the dev site as of Nov 28–29; the submission must
  keep working and demoing without it. Re-check before Sprint 4.
- The dev site is a $0 Standard trial to **Dec 26, 2026** with no payment method
  on file — it deactivates Dec 26, inside the Jan 5–Feb 3 judging window. The
  judges' install link is at risk unless that is sorted before Dec 26.
- Research citations in the write-up must keep their caveats: Lokin et al. is a
  spec, not results; BSC-R (arXiv:2609.37475) is scoped, 25% residual on the
  broader suite; Nicholas & Sharma is an unreviewed preprint. Do not use the
  91.7% citation-accuracy figure (not found in its paper) or the 55.8–67.8%
  overstep range (unverified).
- SHIP-18's commit is still owed (Omkar reviews + commits + pushes; Friday
  verifies live). SHIP-19 (rule engine) is next — the verdict is still null
  until it lands, which is expected.
