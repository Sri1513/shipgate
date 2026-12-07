# Codegeist 2026 — Release Readiness Reviewer: System Architecture

**App name:** Release Readiness Reviewer (agent name ≤ 30 chars, fits the `rovo:agent` limit)
**Track:** Apps for Software Teams
**Target bonuses:** Best App with Atlassian MCP, Best Agents (+ Teamwork Graph only if it fits naturally — see §4)
**Deadline:** December 22, 2026, 12:00 PM PT — Devpost, install link + setup instructions + YouTube demo under 5 minutes
**Builder:** one developer (Sri Omkar Reddy Dumpa), near-zero budget, ~4 weeks from Nov 25

## What it is, in one paragraph

A Rovo agent for Jira and Confluence that answers one question at release time:
**"Is this release actually ready to ship — and can you prove it?"**
The release owner points it at a Jira version (or an epic / release ticket). The agent
gathers the linked Jira issues, the test evidence, and the Confluence release docs and
runbook, then produces a cited checklist: what is ready, what is blocked, who owns
each blocker, and what is honestly unknown. Every claim carries a citation (issue key
or page link). Anything without evidence is labelled **Unknown**, never filled in
with a guess. The report is a recommendation — a human still makes the go / no-go call.

---

## 1. Guideline map — every Codegeist requirement, and how this app meets it

| # | Codegeist requirement | How this app satisfies it | Concrete example |
|---|---|---|---|
| 1 | Built on Atlassian Forge | The whole app is a Forge app (`nodejs24.x` runtime, `manifest.yml`, Forge CLI). No external server of our own. | `forge create` → `manifest.yml` declares `rovo:agent`, `rovo:mcp`, `action`, `function`, `macro`, `jira:issuePanel`. Deployed with `forge deploy`, installed from the developer console link. |
| 2 | Integrates with at least one Atlassian product/capability | Integrates with **three**: Jira (issues, versions), Confluence (release docs, runbooks, report write-back), and Rovo (the agent itself). | A readiness check reads Jira issues in version `2.4.0`, reads the Confluence release page, and writes the report back as a Confluence page under the release space. |
| 3 | Track: Apps for Software Teams | Release readiness is a software-team workflow. It sits next to the track's own examples (automated release notes, ADRs, incident post-mortems). | The demo release is a real software scenario: version `2.4.0` of a web app, with feature work, bug fixes, and a database migration. |
| 4 | New app (or older app rebuilt on Forge during the entry window) | Brand-new app, built Nov 25 – Dec 22, 2026, inside the entry window. | Repo created after the contest opened; first commit dated in the entry window. |
| 5 | Bonus: Best App with Atlassian MCP (`rovo:mcp`) | One `rovo:mcp` module (max one per app, verified) exposing 5 tools. Each tool is a Forge `action` with a typed input/output schema. | Tools: `check_release_readiness`, `list_blockers`, `get_release_evidence`, `list_unknowns`, `publish_readiness_report`. Rovo Studio prompt: *"Using the Release Readiness tools, is version 2.4.0 ready to ship? List every blocker with its owner."* The same tools work from an external MCP client (e.g. Claude Code via `https://mcp.atlassian.com/forge/<app-id>`) once a site admin enables external access. Also ships an open-source `skill.md` describing the tools, as the bonus suggests. |
| 6 | Bonus: Best Agents (`rovo:agent` / reusable actions) | One `rovo:agent` with a written prompt, conversation starters, and actions. The `action` modules are reusable — any Rovo agent can call them, not just ours. | Agent prompt (excerpt): *"You are the release-readiness reviewer. Answer only from the evidence the actions return. Every item in your checklist must cite a Jira issue key or a Confluence page. If evidence is missing, say Unknown."* Conversation starters: *"Is version 2.4.0 ready to ship?"*, *"What is blocking the release?"*, *"Who owns the open blockers?"* |
| 7 | Bonus: Best Teamwork Graph Integration (`graph:connector` / Teamwork Graph API) | **Stretch goal, not core.** The app's evidence model is already a graph (issue ↔ page ↔ owner ↔ version). If time permits, one read-only Teamwork Graph query answers "who works on what is linked to this release" across products. | Query: for version `2.4.0`, list the people assigned to its issues and the Confluence pages they edited, via the Teamwork Graph API's curated GraphQL (per-object scopes such as `read:graph:issue:jira`). **Not forced:** the app works fully without it, and the bonus is only attempted after the core is done. See risk #1 in §4. |
| 8 | Bonus: Best Marketplace Published App | **Explicitly out of scope.** A Marketplace listing / review ticket needs a listing, review time, and support commitments a solo dev cannot credibly do in 4 weeks. Stated here so the decision is deliberate, not an oversight. | — |
| 9 | Deliverable: Forge installation link | Judges install on a clean Atlassian Cloud site from the developer console install link. | The Devpost submission links the install URL; the README repeats it with the exact site requirements (see risk #1). |
| 10 | Deliverable: clear setup / testing instructions | README + a seeded test scenario so a judge can run a full check in under 5 minutes with no data of their own. | Test scenario: install → create project `SHIP` from the provided seed (or use the included sample data) → open Rovo chat → ask *"Is version 2.4.0 ready to ship?"* → see the checklist with citations → click through to one blocker and one Confluence page. |
| 11 | Deliverable: public YouTube demo under 5 minutes | Demo video follows the §3.6 script: one release, one check, one blocker, one unknown, one write-back. Shows the Confluence integration and the MCP bonus explicitly. | 0:00–0:40 the problem; 0:40–2:30 live check in Rovo chat; 2:30–3:30 the cited report in Confluence; 3:30–4:20 the same tools called from an external MCP client; 4:20–4:50 close. |
| 12 | Judging: 20% Technological Implementation | Real engineering, not a wrapper: deterministic evidence gathering, citation validation in code, async long-running checks, RAG over the team's own docs. | The checklist's numbers (counts, owners, statuses) are computed in code from API data, not generated by the LLM — see §3.5. |
| 13 | Judging: 20% Design | One job, one screen: a checklist with three states (Ready / Blocked / Unknown), owner avatars, and citations. No settings maze. | The Confluence report page uses the same three states with colour + text (not colour alone), and every item links back to its source. |
| 14 | Judging: 20% Potential Impact | Every software team ships; every one of them has shipped something unready. The problem is universal and the fix is a 5-minute check. | §2 lists six concrete production problems with costs. |
| 15 | Judging: 20% Innovation / Originality | The differentiator is the honesty contract: the agent says "Unknown" instead of inventing a reassuring summary. Most release tooling reports green by default; this one reports what it cannot prove. | Demo deliberately includes a missing test-evidence page so the judge watches the agent say Unknown rather than guess. |
| 16 | Judging: 20% Presentation | Demo video + install link + seeded scenario, all built to be judged cold in under 10 minutes. | See §3.6. |
| 17 | Deadline: Dec 22, 2026, 12:00 PM PT | Build plan in §4 works backwards from Dec 22 with a Dec 19 code freeze and Dec 20–21 for video + submission. | Milestones: Nov 30 core actions working; Dec 7 first end-to-end check; Dec 14 Rovo agent + MCP live; Dec 19 freeze; Dec 21 submit. |
| 18 | First 300 eligible submissions get a swag pack | Nice-to-have, not a driver. Submitting Dec 21 (not Dec 22) helps if the quota is still open. | — |

---

## 2. Real production problems this solves

Six problems that actually happen in big professional companies at release time.
Each one is something a release manager, QA lead, or on-call engineer has lived through.

### P1. The release ships with an untested change
**Problem:** A feature is merged and marked "done" in Jira, but its test evidence lives
in CI, a test-management tool, or a Slack thread — never linked to the release. Nobody
notices until production breaks.
**What it costs:** A bad deploy, a rollback, and an incident review. For a customer-facing
service, one untested change can mean hours of downtime and a public status-page incident.
**How the app catches it:** The check lists every issue in the version and verifies each
one has linked test evidence (a linked test issue, a Confluence test page, or a CI result
reference). An issue with no evidence is not "ready" — it is **Unknown**, and the
checklist names it. Example: `SHIP-142 "Add retry to payment webhook"` is Done in Jira
but has no test link → the report shows it under Unknown with owner @priya.

### P2. A compliance audit fails on traceability
**Problem:** In regulated industries (healthcare, finance, automotive) an auditor asks:
"Show me the spec this change implements, the work that implemented it, and the test
that proved it." The spec is a Confluence page, the work is a Jira issue, the test is
elsewhere — and nobody linked them.
**What it costs:** Failed audit, delayed release, or a release that ships without the
paper trail and gets flagged months later.
**How the app catches it:** The check walks the chain spec → issue → test for every
issue in the release and reports the gaps as missing links, with the exact page and
issue that need linking. Example: Confluence spec "Payment retries (v2)" has no linked
Jira issue, and `SHIP-138` has no linked spec → both appear as traceability gaps.

### P3. The release manager burns a day chasing owners
**Problem:** The day before release, someone (usually the release manager) manually
opens every issue, checks its status, messages owners on Slack, and builds a spreadsheet
of what is left. It takes hours, it is out of date the moment it is finished, and it
has to be redone for every release.
**What it costs:** A full working day per release, per release manager — and the
information is stale before the go/no-go meeting starts.
**How the app prevents it:** One question — *"Is version 2.4.0 ready?"* — returns the
same list in under a minute, with owners attached to every open item, generated live
from Jira and Confluence. Example: the report lists 3 open blockers with owners
(@ana, @ben, @priya) and the exact issue keys, so the meeting starts from the list
instead of building it.

### P4. The rollback happens because the runbook was stale
**Problem:** The Confluence runbook for the release was written for the last release.
A step changed (new migration, new flag, new service) and nobody updated the page.
The deploy follows the old steps and fails, or the rollback procedure does not match
the current system.
**What it costs:** A failed deploy that a correct runbook would have prevented, plus
a longer incident because the rollback steps were wrong too.
**How the app catches it:** The check compares the runbook page's last-updated date
against the release's scope: if the release touches a database migration or a
feature flag and the runbook has not been updated since the last release, that is
flagged as a risk with a link to the page. Example: runbook "Release 2.4.0 runbook"
last edited Nov 3, but `SHIP-151` (a Postgres migration) landed Nov 18 → flagged:
"Runbook may be stale — migration landed after the last runbook edit."

### P5. A blocker has no owner — or its owner is away
**Problem:** An issue is open and blocking the release, but it is unassigned, or its
assignee is on leave. Nobody notices until release day, when someone asks "who is
doing this?" and the room goes quiet.
**What it costs:** A release delayed by days, or a release that ships with a known
hole because the blocker was quietly dropped from the list.
**How the app catches it:** Every open blocker is listed with its owner, or explicitly
marked **"No owner"**. Unassigned blockers are sorted to the top of the report.
Example: `SHIP-147 "Fix rate-limit headers"` — status In Progress, assignee: none →
top of the Blocked list, labelled "No owner — needs one before go/no-go."

### P6. The release decision is made on vibes, with no written record
**Problem:** The go/no-go call happens in a meeting from memory. Two weeks later,
when something breaks, nobody can reconstruct what was known at decision time, what
was waived, and who waived it.
**What it costs:** No accountability, repeated mistakes, and no way to learn from the
last release.
**How the app prevents it:** Every check is saved as a timestamped Confluence page
(the report), with the evidence as it stood at check time. A waived blocker is
recorded as waived, by whom, in the report — not forgotten. Example: the Dec 19
check shows `SHIP-149` waived by @ana with the note "accepted risk, low traffic
feature" — visible in the report history next to the Dec 21 re-check.

---

## 3. System architecture

### 3.1 Modules (Forge `manifest.yml`) — all names verified against Atlassian docs unless noted

| Module | Key | What it does |
|---|---|---|
| `rovo:agent` | `release-readiness-agent` | The Rovo agent. Prompt + conversation starters + actions. This is the user-facing entry point in Rovo chat. |
| `rovo:mcp` | `release-readiness-mcp` | Exposes the same actions as MCP tools (max one `rovo:mcp` per app, max 50 tools — verified). Usable from Rovo Studio and external MCP clients. |
| `action` | `fetch-release-issues`, `fetch-release-docs`, `fetch-test-evidence`, `run-readiness-check`, `publish-readiness-report` | Reusable actions. The agent and the MCP server both call them. Each is a Forge function with a typed input/output schema. |
| `function` | `resolver`, `check-worker`, `publish-worker` | Handlers behind the actions and the async workers. |
| `macro` | `readiness-report-macro` | Confluence macro that embeds the latest readiness report on a release page. |
| `jira:issuePanel` | `release-readiness-panel` | Panel on a Jira issue (e.g. the release/epic ticket) showing the latest check summary. |
| `confluence:contentBylineItem` | `readiness-byline` | Small readiness badge on the Confluence release page. (Module name verified as existing; exact rendering behaviour to confirm at build time.) |

**Not used in v1 (flagged, not assumed):** `rovo:agentConnector` — named in the
contest bonus text but its manifest shape was not independently verified, and the
app does not need it. `rovo:skill` as a standalone module — same: the agent's
`skills` property is verified, a standalone `rovo:skill` module is not, so v1
ships the agent prompt + actions + a repo `skill.md` instead.

### 3.2 Data flow, end to end

```
Release owner (Rovo chat / MCP client / Jira panel / Confluence macro)
        │
        ▼
┌──────────────────────────── Forge app ────────────────────────────┐
│  rovo:agent ──prompt──► actions (fetch-release-issues,             │
│  rovo:mcp ──tools───►  fetch-release-docs, fetch-test-evidence)    │
│                                                                     │
│  1. COLLECT (deterministic, in code — no LLM)                       │
│     Jira API: issues in version/epic, status, assignee, links      │
│     Confluence API: release page, runbook, test-evidence pages     │
│     → evidence bundle: { issue, status, owner, links, page,        │
│       lastUpdated } — every item keeps its source pointer           │
│                                                                     │
│  2. COMPUTE (deterministic, in code — no LLM)                       │
│     counts: total / done / open / blocked / unassigned              │
│     traceability: spec→issue→test links present or missing          │
│     staleness: runbook last-updated vs. last scope-changing issue   │
│     → structured facts + a list of unknowns                         │
│                                                                     │
│  3. SYNTHESISE (LLM, async Forge function, 900s budget)             │
│     Gemini API: evidence bundle + computed facts in, cited          │
│     checklist out. Prompt forbids any claim without a citation.     │
│                                                                     │
│  4. VALIDATE (deterministic, in code — no LLM)                      │
│     every checklist line must cite a real issue key or page id      │
│     from the evidence bundle; lines that fail are rewritten to      │
│     "Unknown — no evidence found" or dropped                        │
│                                                                     │
│  5. WRITE BACK                                                       │
│     Confluence: report page under the release space (versioned)     │
│     Jira: comment/summary on the release ticket (optional)          │
│     Forge storage (KVS): check snapshot + history                   │
└─────────────────────────────────────────────────────────────────────┘
        │
        ▼
  Cited checklist: Ready / Blocked / Unknown, owners, links, timestamp
```

**Why the flow is split this way:** the 25-second synchronous Forge limit is
real, and a release check touches dozens of API calls. So the user-facing action
returns immediately ("Check started — I'll post the report when it's ready"),
the heavy work runs in an async function (up to 900s, verified), and the report
is written back to Confluence where the team already works. The LLM never
touches Jira or Confluence directly — it only ever sees the evidence bundle.

### 3.3 Where the AI runs, and why

| Piece | Where it runs | Why |
|---|---|---|
| Agent orchestration (which action answers which question) | Rovo (Atlassian's model, driven by our `rovo:agent` prompt) | That is what `rovo:agent` is for; no extra cost, no extra hosting. |
| Checklist synthesis (turning evidence into readable prose) | **Gemini API, called from a Forge async function** | Forge gives 512MB (up to 1,024MB) and 25s sync / 900s async — enough to *call* a model, not to *host* one. Gemini's free tier keeps the budget at ~$0. The call goes out via Forge's external fetch permission. |
| Evidence gathering, counting, traceability, staleness, citation validation | Forge functions, plain code | Deterministic work must never be left to an LLM. This is also what makes the "never invent evidence" claim true rather than a prompt wish. |
| Retrieval (RAG) | Lightweight, in the Forge function | No vector DB in v1. Retrieval = the evidence bundle itself: the app fetches exactly the issues/pages linked to the release, ranks them by relevance to each checklist item, and passes the top items to Gemini. This is retrieval over the team's own data, scoped to one release — it does not need pgvector at this size. (Omkar's pgvector experience is the story for the demo and the write-up, not a v1 dependency.) |

### 3.4 Storage

| What | Where | Why |
|---|---|---|
| Check snapshots + history (one record per check: version, timestamp, counts, blockers, unknowns, waivers) | **Forge storage (KVS, `@forge/kvs`)** — verified pattern | Per-installation, no external DB, no cost. Enough for "show me the last 3 checks". |
| The report itself | **Confluence page** (created/updated by the app) | The team already lives in Confluence; the report is versioned, commentable, and auditable there. Confluence is the source of truth, KVS is the index. |
| Evidence (issues, pages, test links) | **Not copied.** Read live from Jira/Confluence at check time | Copying evidence creates staleness — the exact problem in §2 P4. The snapshot stores pointers (issue keys, page ids) + the values observed at check time. |
| User settings (which project/version, evidence sources, who gets notified) | Forge storage (KVS) | Small key-value data, per installation. |
| Future option, not v1 | Forge SQL (TiDB, MySQL-compatible — verified to exist) | Only if check history outgrows KVS or the app needs real queries across releases. |

### 3.5 How "never invent evidence" is enforced (the core of the product)

This is not a prompt instruction — it is enforced in code, in four layers:

1. **Evidence-only input.** The LLM receives only the evidence bundle and the
   computed facts. It has no access to Jira or Confluence and no general
   knowledge to fall back on. If a fact is not in the bundle, the model cannot
   have seen it.
2. **Deterministic facts, not LLM facts.** Counts, statuses, owners, link
   presence, and runbook staleness are computed in code (§3.2 steps 1–2). The
   LLM writes prose around numbers it did not produce.
3. **Citation validation in code.** After the LLM returns the checklist, a
   validator checks every line for a citation (Jira issue key or Confluence
   page id) that exists in the evidence bundle. A line whose citation is
   missing or does not match the bundle is rewritten to
   **"Unknown — no evidence found"** or dropped. This is the layer that makes
   the promise hold even if the model misbehaves.
4. **Unknown is a first-class state.** The report template has three states —
   Ready, Blocked, Unknown — and Unknown is shown prominently, not hidden.
   A check that finds nothing is a valid result, not a failure.

And one product rule on top: **the app never approves a release.** It
recommends. A human marks go / no-go. That keeps the agent honest and keeps
the team accountable.

### 3.6 Auth, scopes, and permissions

- **Acting identity:** actions run as the app (`asApp`) for reads where the
  data is workspace-wide, and as the user (`asUser`) where the write-back
  must respect that user's permissions. Exact split to be settled at build
  time; the default is asApp for reads, asUser for writes.
- **Scopes (to be confirmed by `forge lint` at build time — it adds the exact
  ones):** `read:jira-work`, `write:jira-work` (comment on the release ticket),
  `read:confluence-content.all`, `write:confluence-content` (create/update the
  report page), `storage:app`, plus `read:graph:issue:jira` and friends **only
  if** the Teamwork Graph stretch goal is attempted. External fetch permission
  for the Gemini API call.
- **MCP external access:** off by default per site — a site admin enables it
  (Apps → Sites → Connected apps). The demo shows this step so judges are not
  surprised by it.
- **Data stays in the workspace:** app-based MCP tools can only access data in
  the workspace where the app is installed (verified). No evidence leaves
  Atlassian except the evidence bundle sent to Gemini for synthesis — and the
  README says so plainly, with the option to keep synthesis to Rovo only
  (smaller checklist, no external call) if a team prefers.

### 3.7 Demo scenario (under 5 minutes)

Seeded project `SHIP`, version `2.4.0`, Confluence space `SHIP` — all provided
in the repo's setup instructions so a judge can reproduce it cold.

| Time | What the judge sees |
|---|---|
| 0:00–0:40 | The problem, in one screen: a release page and a Jira version with 14 issues — nobody knows if it is ready. |
| 0:40–2:30 | Live, in Rovo chat: *"Is version 2.4.0 ready to ship?"* The agent runs the check. The answer: 9 ready, 3 blocked, 2 unknown. Each item cites an issue or a page. One blocker has no owner; one item is Unknown because its test evidence page does not exist — the agent says so instead of guessing. |
| 2:30–3:30 | The report, written back as a Confluence page: the same checklist, with links, owners, and a timestamp. The release manager waives one blocker in the page; the history shows it. |
| 3:30–4:20 | The MCP bonus, from an external client: the same `check_release_readiness` tool called from Claude Code, returning the same cited checklist. |
| 4:20–4:50 | Close: what it is, where to install it, and the one-line pitch — "It tells you what you cannot prove, not what you want to hear." |

---

## 4. Build reality check

### 4.1 What is genuinely buildable by one developer before Dec 22, on ~$0

Yes — the core is buildable. Honest scope:

- **Forge app skeleton + manifest** (1–2 days): `forge create`, modules, scopes, deploy.
- **Evidence actions** (4–5 days): fetch issues, docs, test evidence. Plain API
  calls; this is the bulk of the real work and it is deterministic.
- **Async check worker + Gemini synthesis + citation validator** (4–5 days):
  the heart of the app. Gemini free tier for the LLM calls.
- **Confluence write-back + macro + Jira panel** (3–4 days): UI Kit, simple
  components, no custom UI framework needed.
- **Rovo agent prompt + conversation starters + `rovo:mcp` tools + `skill.md`**
  (2–3 days): mostly writing, plus wiring the tools to the same actions.
- **Seeded demo data + README + install link + video** (3–4 days): the
  deliverables judges actually touch. Budget real days for this, not hours.

Total: roughly 3–3.5 weeks of focused evening/weekend work from Nov 25, which
fits the Dec 19 code freeze with a small buffer. The plan assumes no new
Atlassian product to learn beyond Forge + Jira/Confluence REST APIs, and no
paid service anywhere.

### 4.2 What to cut if time runs short (in priority order — cut from the top)

1. **Teamwork Graph integration.** It is a bonus, not the product. Cut first,
   no hesitation. The app is complete without it.
2. **Jira issue panel.** Nice surface, not the core. The Rovo chat + Confluence
   report already cover the workflow.
3. **Confluence macro embed.** Same reasoning — the report page works without
   the macro; the macro is a convenience.
4. **Multi-release history / trends.** Keep "last check" and "previous check";
   drop the trend view.
5. **External MCP client demo polish.** Keep the `rovo:mcp` tools (they are
   the bonus) but cut the fancy Claude Code segment of the video to a single
   screen recording if time is short.
6. **Marketplace listing.** Already out of scope (§1 #8). Do not let it creep
   back in under deadline pressure.
7. **Never cut:** the evidence actions, the citation validator, the Unknown
   state, the Confluence write-back, or the demo video. Cutting any of those
   cuts the product.

### 4.3 Top 3 risks, with mitigations

**Risk 1 — Rovo is paid-only, and Teamwork Graph scopes need an org admin.**
A judge testing on a clean free site may not have Rovo at all, and installing
an app with Teamwork Graph scopes needs an organization admin.
*Mitigation:* the app must be demonstrable without Rovo. The Confluence
macro + Jira panel + MCP tools work without the agent, and the README tells
judges exactly which site plan to use (a Standard or Premium trial includes
Rovo). The video shows the Rovo path; the install instructions show the
no-Rovo path. And this is another reason the Teamwork Graph bonus is cut
first — it is the piece most likely to fail on a judge's clean site.

**Risk 2 — Gemini free-tier limits + Forge's 25-second sync limit.**
A big release means many API calls and a large evidence bundle; the free tier
can rate-limit, and a synchronous function will time out at 25 seconds.
*Mitigation:* all heavy work runs in async functions (up to 900s, verified),
evidence bundles are capped (top N items per category, with a note when
truncated), results are cached in KVS per version so a re-check is cheap, and
the deterministic computation happens before the LLM call so the model only
ever sees a small, dense input. If Gemini rate-limits, the check degrades
gracefully: the report still publishes with the computed facts and a note
that the prose summary was skipped — the facts are the product, the prose is
not.

**Risk 3 — `rovo:mcp` is in Preview and the rules move.**
Verified from Atlassian's docs: Rovo MCP is in Preview and "may be subject
to shorter deprecation windows", and from January 5, 2027 apps defining
`rovo:mcp` must also define `app.rovo` metadata or deployments are blocked.
*Mitigation:* pin the Forge CLI and `@forge/api` versions at the start and do
not upgrade mid-build; keep the MCP surface small (5 tools, all backed by
the same actions the agent uses, so a change in one place fixes both); add
the `app.rovo` metadata from day one so the January rule is already
satisfied; and keep the agent + macro + panel working even if the MCP module
had to be removed — the product does not depend on any single bonus.

---

## Appendix — what was verified, and what was not

**Verified against Atlassian's developer docs on Nov 25, 2026:**
`rovo:mcp` (Preview, max one per app, max 50 tools, tools reference `action`
keys, available to Rovo Studio and third-party MCP clients); `rovo:agent`
(prompt mandatory, actions/skills/conversation starters optional);
`action` and `function` modules; `jira:issuePanel`; `macro` (Confluence);
`confluence:contentBylineItem` (exists as a module); Forge invocation limits
(25s sync, 55s for action/web-trigger, 900s async with `timeoutSeconds`,
512MB default / 1,024MB max, 5MB payload); Forge storage KVS (`@forge/kvs`)
and Forge SQL (TiDB, MySQL-compatible); Teamwork Graph API (Preview since
Oct 15, 2026, curated GraphQL, per-object scopes such as
`read:graph:issue:jira`, raw Cypher refused, Rovo paid-only, org admin needed
for Teamwork Graph scopes).

**Not independently verified — confirm at build time:**
the exact `rovo:agentConnector` manifest shape (named in the contest bonus
text, not needed for v1); the exact `rovo:skill` standalone module shape
(the agent's `skills` property is verified; a standalone module is not);
the precise external-fetch permission syntax for calling Gemini from Forge
(the mechanism is `permissions.external` in the manifest — confirm the exact
keys against the docs before writing it); the exact Confluence scope names
(`forge lint` will add the correct ones); the `app.rovo` metadata format
(required from Jan 5, 2027 — add it early, verify the format then).

**Contest facts used:** only the Codegeist 2026 rules as given in the task
brief (Gemini's research of the official rules, pasted by Omkar). No other
contest facts were invented. If any rule above conflicts with the official
Devpost page, the Devpost page wins.
