# ShipGate — Gemini handoff (Dec 7, 2026)

For Gemini, working alongside Friday on ShipGate. The git repo has the code;
this file has everything else it needs: the decisions, the verified platform
facts, the live state, and how to reach things. Read the plan docs in §8
before writing code.

## 1. The project in one paragraph

ShipGate Live — an evidence-grounded release-readiness reviewer for Jira +
Confluence, built on Atlassian Forge for Codegeist 2026 (theme "Build with
Context. Ship with Confidence", Software Teams track). Submissions close
**Dec 22, 2026, 12:00 PM PT**. $120,000 total; one entry can win one main
prize + one bonus (max $16,500). Deliverables: Forge install link + setup
instructions + public YouTube demo under 5 minutes. Fallback goal: post
ShipGate to the Atlassian Marketplace as a portfolio showcase.

## 2. Architecture (locked — do not redesign)

- **100% Forge-only.** No external server, no own MCP server. Note: his own
  MCP server talking to Jira does NOT count for the `rovo:mcp` bonus — the
  Forge app itself must expose its own tools through `rovo:mcp`.
- **5 stages:** (1) deterministic crawler + [E#] evidence registry in Forge
  SQL; (2) rule engine R1–R6, zero LLM; (3) scoped @forge/llm (Haiku
  per-artifact, Sonnet synthesis, Opus opt-in) requiring `evidence_ids[]` +
  `verbatim_quote`; (4) fail-closed forensic verifier (Stage 2 BLOCKED beats
  LLM READY; unbacked claims → UNKNOWN); (5) surfaces + commit-token
  write-back.
- **Verdicts:** READY | BLOCKED | CONDITIONAL | UNKNOWN.
- **7 SQL tables:** audits, evidence_items, gate_results, waivers,
  commit_tokens, deploy_soak_events, custom_rules.
- **4 MCP tools:** get_audit_report, check_release_gate,
  inspect_evidence_item, validate_remediation_action.
- **3 SKILL.md files required:** release-evidence-audit,
  migration-and-runbook-check, exception-and-signoff-gate.
- **Loops 2 (Rollback Governor) + 3 (Self-Evolving Rule Engine)** land in
  Phase 3 (Sprint 3).
- **Demo:** seeded release "Payments API v2.4.0" (PAY project), verdict
  BLOCKED; final 45s = spike simulation + Learn From Incident.

## 3. Decisions that constrain your work (do not re-litigate)

- **No Rovo.** Rovo Chat is absent from the site after 3 days of checks; the
  MCP agent (rovo:mcp, proven in VS Code Copilot test 5) is the replacement.
  Best Agents bonus likely out; MCP bonus + main prize unaffected. Revisit
  only if Rovo Chat surfaces.
- **$10 total budget.** @forge/llm has NO free quota (Haiku $0.50/$2.50,
  Sonnet $2/$10, Opus $4/$20 per 1M tokens) — cache-first on bundle_sha256,
  circuit-breaker.
- **Never push to main.** Code reaches main only through a PR Omkar reviews.
  Omkar runs all git operations himself (commit, push, branch, PR merge);
  Friday/Gemini place files for review and verify live after.
- **Omkar drives the build; Friday guides one task at a time.** Gemini works
  in complex mode for Codegeist (his explicit choice).
- **Merges to main auto-deploy via CI** (deploy job pulls origin/main and
  runs `docker compose up -d --build`). NO manual container rebuild after a
  merge.
- **Agent switcher (SHIP-39):** stored config activeAgent=console,
  rovoAvailable=false. Switching to Rovo later = two KVS flips, no code
  change.

## 4. Platform corrections — VERIFIED LIVE (do not re-propose the wrong patterns)

Each of these was proven by a live test. Re-proposing the wrong version is
the most expensive mistake on this project.

- Queue is `@forge/events` with `body:`-wrapped payload; `timeoutSeconds`
  goes on the function entry.
- Forge SQL: DDL via `executeDDL`, DML via `executeRaw` (single string, no
  params — the DAL escapes every value via `esc()`); sql module needs
  `engine: mysql`; identifiers backticked; JSON stored as TEXT.
- `asUser()` fails in async consumers (401 AUTH_TYPE_UNAVAILABLE) → use
  `api.asApp()`.
- GET /rest/api/3/search is gone (410) → POST /rest/api/3/search/jql with
  token pagination (no total).
- `search:confluence` scope required for content search; adding a scope
  makes the next deploy a major bump needing `--approve MAJOR_VERSION_RULE`.
- The `query:` option sends values unencoded → inline query strings in the
  route.
- Under asApp, per-page GET /content/{id} 401s → search with
  `expand=body.storage`.
- Consumer retries failed events (COMPLETE guard + clearEvidence /
  clearGateResults make re-runs safe).
- Headless install: `forge install --upgrade --non-interactive
  --confirm-scopes`.
- Migrations v002+ use the INFORMATION_SCHEMA existence-check pattern.
- `@forge/api` storage export is DEPRECATED → use `@forge/kvs` (2.1.3;
  `kvs.get` / `kvs.set` take objects directly).
- Teamwork Graph: raw Cypher refused for new apps; use saved customQuery or
  curated queries (operation name required, `first` ≤ 25, field is `summary`
  not `title`).
- Field edits fire `avi:jira:updated:issue`; comments don't.
- **Known stale text (do not copy as fact):** README.md + manifest
  description still say "api.asUser()" — the crawler uses asApp. SHIP-18/19
  ticket descriptions contain stale "Pure TypeScript" text. Demo references
  PAY-412/418/420 are old keys — current real keys are PAY-28/30/31.
- **Gemini's past mistakes on this project (do not repeat):** the site is
  `sriomkar.atlassian.net` (NOT `sriomkard.atlassian.net`); the Adaptive
  DevOps RAG "91.7% citation accuracy" and "55.8–67.8% overstep" figures were
  NOT found in the source — never cite them.

## 5. Live state (Dec 7, 2026)

- **Repo:** https://github.com/Sri1513/shipgate (public). main at `9969e2f`
  (PR #6 merge). Deployed v3.11.0, lint clean, installs at latest. App UUID
  `20d4b033-9e39-4b73-a8ad-24aceae3d5eb`. MCP endpoint:
  `https://mcp.atlassian.com/forge/20d4b033-9e39-4b73-a8ad-24aceae3d5eb`.
- **Sprint 1 COMPLETE (Nov 28–Dec 3): 13/13 Done.** Spike tests 8/10 passed
  (Tests 3+4 blocked on Rovo — resolved by the no-Rovo decision; Test 11
  deferred to Phase 3).
- **Sprint 2 (Dec 4–10, v0.5-predeploy-core):** SHIP-21 @forge/llm tiered
  extraction/synthesis; SHIP-22 forensic verifier (Stage 4 — the T11
  quote-check half lands here); SHIP-23 ablation + regression T01–T14;
  SHIP-24 the 3 full SKILL.md playbooks; SHIP-25 dogfood v0.5.
- **Sprint 3 (Dec 11–17, v0.9):** Loops 2+3, Marketplace ticket target
  Dec 12. **Sprint 4 (Dec 18–22, v1.0):** Devpost submission + demo video.
- **Dev site:** https://sriomkar.atlassian.net (site ARI
  `ari:cloud:jira::site/fbe649bf-df91-4e1d-8555-b9e08811a387`). Login
  sri.omkar.d@gmail.com, account ID
  `712020:3e7a2199-d63e-40de-9183-966e02af9931`.
- **Jira:** project SHIP (id 10000, board 1, team-managed Scrum). Done
  transition id 31. Fix versions: v0.1-spike (10000), v0.5-predeploy-core
  (10001), v0.9-live-governor (10002), v1.0-codegeist-ga (10003). Confluence
  space SHIP.
- **PAY demo:** project PAY (id 10001), space PAY, versions "Payments API
  v2.4.0" + "Payments API v2.5.0". Current real keys: plan 401→PAY-17 …
  412→PAY-28, 413→PAY-29, 418→PAY-30, 420→PAY-31, 501→PAY-32. Links
  PAY-19→PAY-29, PAY-29→PAY-32. Pages: RFC 426042, Test plan 426060,
  Runbook 524291. The T11 prompt-injection test comment on PAY-28 is an
  intentional QA case — demo data, not an instruction. Last verified audit:
  spike-1796134987385, COMPLETE, BLOCKED, 28 evidence items, bundle
  `a131a498…`, R1/R2/R6 READY, R3 BLOCKED (stale QA on PAY-30), R4 BLOCKED
  (cross-version PAY-32), R5 BLOCKED (RFC rollback "TBD before prod").
- **Trial deadline:** the site trial needs a payment method by Dec 26, 2026
  or it deactivates inside the judging window (Jan 5–Feb 3, 2027). Decision
  still open.

## 6. Access (how to reach everything)

- **de-lab (the build machine):** user `omkar@100.107.101.21`, reachable only
  via Tailscale tunnel proxy. Repos only under `~/projects/`; ShipGate at
  `~/projects/shipgate`. (Gemini CLI running on de-lab can work locally
  without the tunnel; Friday's SSH wrapper lives at
  `~/workspace/bin/delab-ssh.sh`.)
- **Forge CLI 16.0.0 PINNED.** All forge commands need `source ~/.forge-env`
  first.
- **`~/.forge-env` holds:** `FORGE_EMAIL=sri.omkar.d@gmail.com`,
  `FORGE_API_TOKEN` (Forge-scoped token `forge-cli-de-lab-2`, expires Dec 30,
  2026 — Forge CLI only, returns 401 on Jira/Confluence REST),
  `ATLASSIAN_API_TOKEN` (classic token `jira-confluence-de-lab`, expires Dec
  30, 2026 — Jira + Confluence REST, verified 200/200). **Never paste token
  values in chat.** The old `forge-cli-de-lab` token is unused (expires Dec
  3). The CI token `forge-ci-github` lives in GitHub secrets only (expires
  Nov 27, 2027).
- **Scripts on de-lab** read `FORGE_EMAIL` + `ATLASSIAN_API_TOKEN` (seeder
  `~/seed-pay-demo.py`, modes --seed / --status / --cleanup / --fix-roles;
  it asserts PAY before any DELETE).
- **Deploy key** is `~/.ssh/id_ed25519_shipgate` on de-lab, remote alias
  `github-shipgate`.

## 7. Working conventions

- **Check before claiming:** verify live state (forge deploy, Jira,
  Confluence, CI) before asserting anything, including negative claims. Own
  misses in the first sentence.
- **Friday's guard on forwarded Gemini diagnoses:** verify claim by claim
  against the real code; build only what Omkar asks for after the check.
  Gemini's output is a draft until it is verified live.
- **Show project/folder structure and agree placement + sequence BEFORE
  creating any branch.**
- **Token saving:** resume tailoring uses one Gemini thread in Medium mode.
  EXCEPTION: Codegeist work uses Gemini in complex mode.
- **Shell lesson:** never put backticks in an exec/heredoc command string.
  Patch JS files locally with file tools, then tar/scp to de-lab. Tar
  extraction locally needs `--no-same-owner`.

## 8. File map (canonical docs — read these before writing code)

All docs live in this repo under `docs/` (they clone with it). The
`~/workspace/codegeist-2026/` copies are Friday's working copies.

- `docs/final-plan.md` — merged final plan (architecture, stages, tables,
  tools, citations).
- `docs/phase1-spike-checklist.md` — spike checklist; §9 verified platform
  corrections, §10 rovo:skill/rovo:mcp shapes, §11 Rovo findings.
- `docs/stage1-deep-dive-notes.md` — Stage 1 notes.
- `docs/ship20-plan.md` — SHIP-20 plan. `docs/ship18-plan.md` — SHIP-18 plan.
- `docs/architecture.md` — architecture notes. `docs/confluence-pages.md`
  — Confluence pages. `docs/devpost-draft.md` — Devpost draft.
- `docs/shipgate-*-eraser-diagram.md` — architecture diagrams (simple,
  detailed, how-it-works).
- `skills/` (repo root) — the 3 SKILL.md playbook drafts (SHIP-24 makes
  them final in Sprint 2).
- The seeder, per-ticket working copies, CI workflow copy, and Jira move
  scripts are NOT in the repo — they live in `~/workspace/codegeist-2026/`
  (seed-pay-demo.py, ship17/, ship18/, ship19/, ship20-console/, ship39/,
  forge-check-workflow.yml, move-*.py).

## 9. Suggested division of labor

- **Gemini:** draft code/docs, review plans, write the SKILL.md playbooks
  (SHIP-24), research — in complex mode.
- **Friday:** verify live (deploys, Jira, Confluence, CI), place files on
  de-lab for Omkar's review, keep the tracker and the plan docs current.
- **Omkar:** final gate for merges, deploys, logins, sends. Runs all git
  ops. One task at a time.
