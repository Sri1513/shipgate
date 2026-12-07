# ShipGate Live — How It Works, detailed (Eraser.io diagram-as-code)

**Built 2026-12-01.** The detailed next version of the 6-node "How It Works"
image: every stage expanded into its important pieces, with the connections
between them. Same format as the other ShipGate Eraser files — paste the code
block below into Eraser.io (diagram.new → paste).

**What each group is:**
- **Surfaces** — who asks for a verdict (Console, MCP, the SHIP-39 switcher, Rovo pending).
- **Inputs** — what the gate reads (Fix Version, issues, Confluence pages, remotelinks, Teamwork Graph).
- **Stage 1–5** — the pipeline, one group per stage, each node a real piece of the build.
- **Storage** — the Forge SQL ledger all stages read and write.
- **Live Loops** — Loops 2–3, after the release ships.

**Status honesty (read before presenting this as built):**
- Stages 1–2 are **verified live** (SHIP audit + PAY audit, Dec 1).
- Stages 3–4 are **Sprint 2 (SHIP-21/22) — not built yet**.
- Teamwork Graph customQuery, write-back, macro/issuePanel are **Sprint 3**.
- Loops 2–3 are **Phase 3**.
- Rovo is **pending** (no Rovo Chat on the site); MCP is the active agent (SHIP-39).

**Icon honesty:** Forge SQL uses icon `database`, NOT `postgresql` (Forge SQL
runs the MySQL engine). Icons are Lucide names.

```eraser
title ShipGate Live — How It Works (Detailed)
direction right

// 1. SURFACES & AGENTS — who asks for a verdict
Surfaces [color: green] {
  Console [icon: chrome, label: "Console\nJira project page\nStart audit · Gate · Report"]
  MCP [icon: server, label: "MCP client\nVS Code Copilot · ACTIVE\n4 tools · proven test 5"]
  Switcher [icon: toggle-left, label: "Agent switcher (SHIP-39)\nKVS config · MCP default\nRovo = 2 flips, no code"]
  Rovo [icon: message-circle, label: "Rovo Chat\nPENDING — no Rovo\non site · plug in later"]
}

// 2. INPUTS — what the gate reads
Inputs [color: blue] {
  FixVersion [icon: git-branch, label: "Jira Fix Version\nPayments API v2.4.0"]
  Issues [icon: list, label: "Jira issues\nstatus · assignee · priority\nfixVersions · comments · links"]
  Pages [icon: book-open, label: "Confluence pages\nRFC · Test plan · Runbook\nstorage HTML"]
  RemoteLinks [icon: link, label: "remotelinks\nunlinked pages via\nJira issue links"]
  TeamGraph [icon: layers, label: "Teamwork Graph\nSprint 3 · saved Cypher\ncustomQuery"]
}

// 3. STAGE 1 — CRAWL: bounded async crawler + [E#] registry (VERIFIED)
Stage1Crawl [color: teal] {
  StartAudit [icon: play, label: "Start audit\nQUEUED row first\nasync consumer"]
  AsApp [icon: key, label: "api.asApp() reads\nasUser 401s in consumer"]
  JiraSearch [icon: search, label: "POST /search/jql\nGET search gone (410)\ntoken pagination · ≤150 · depth ≤2"]
  ConfSearch [icon: search, label: "Confluence search\nexpand=body.storage\nper-page GET 401s · ≤25 pages"]
  Normalize [icon: file-text, label: "ADF + HTML → text\nentity decoding\nheading-split chunks"]
  Hash [icon: hash, label: "SHA-256 per item\nbundle hash\nraw_excerpt ≤ 6000 chars"]
}

// 4. STAGE 2 — RULES: deterministic, zero LLM (VERIFIED)
Stage2Rules [color: orange] {
  InMemory [icon: cpu, label: "Runs in-memory\non crawled items\n(structured fields)"]
  R1 [icon: alert-triangle, label: "R1 open P0/P1"]
  R2 [icon: user-x, label: "R2 missing owner"]
  R3 [icon: clock, label: "R3 stale QA\nQA verified vs\nLast commit"]
  R4 [icon: git-branch, label: "R4 cross-version"]
  R5 [icon: file-warning, label: "R5 stub runbook\nTBD / TODO"]
  R6 [icon: hourglass, label: "R6 expired waiver"]
  GateRows [icon: database, label: "gate_results\n1 row per check"]
  Overall [icon: scale, label: "Any BLOCKED → BLOCKED\nelse UNKNOWN → UNKNOWN\nelse READY"]
}

// 5. STAGE 3 — @forge/llm (SPRINT 2 — SHIP-21, not built yet)
Stage3LLM [color: purple] {
  Cache [icon: database, label: "Cache-first\non bundle_sha256"]
  Haiku [icon: zap, label: "Haiku\nper-artifact extraction"]
  Sonnet [icon: zap, label: "Sonnet\ncross-artifact synthesis"]
  Opus [icon: zap, label: "Opus opt-in\nDeep Compliance Audit"]
  StrictJSON [icon: code, label: "Strict JSON\nevidence_ids[] +\nverbatim_quote"]
  Breaker [icon: shield, label: "Circuit-breaker\ncaps calls · no free\nLLM quota"]
}

// 6. STAGE 4 — VERIFIER: fail-closed (SPRINT 2 — SHIP-22, not built yet)
Stage4Verifier [color: red] {
  QuoteCheck [icon: check-square, label: "Quote check\nexact substring\nin stored text"]
  IDCheck [icon: fingerprint, label: "ID validation\n[E#] must exist"]
  Override [icon: scale, label: "Mechanical override\nStage 2 BLOCKED\nbeats LLM READY"]
  Stale [icon: clock, label: "Staleness check\ncited item changed?"]
  Ablation [icon: flask-conical, label: "Strict P0 ablation\nre-check"]
  T11 [icon: bug, label: "T11 injection test\nPAY-412 comment\ncaptured, ignored"]
  Unknown [icon: help-circle, label: "Unbacked claim\n→ UNKNOWN\n+ reason + owner ask"]
}

// 7. STAGE 5 — VERDICT + WRITE-BACK
Stage5Verdict [color: green] {
  Verdict [icon: check-square, label: "Verdict\nREADY · BLOCKED\nCONDITIONAL · UNKNOWN"]
  Conditional [icon: hourglass, label: "CONDITIONAL\nnamed approver +\ncontrol + expiry"]
  CommitToken [icon: lock, label: "commit_token\nsingle-use · bound to\nbundle_sha256 · human click"]
  Publish [icon: file-text, label: "Publish Go/No-Go\nConfluence page"]
  PostBlockers [icon: message-circle, label: "Post Jira blockers\nLog waivers"]
  Drift [icon: refresh-cw, label: "Drift trigger\nissue/page updated\n→ STALE · token void"]
}

// 8. STORAGE — the ledger
Storage [color: purple] {
  Ledger [icon: database, label: "Forge SQL ledger\n audits · evidence_items\n gate_results · waivers\ncommit_tokens · soak_events\ncustom_rules"]
}

// 9. LIVE LOOPS — after the release ships (PHASE 3)
LiveLoops [color: yellow] {
  Governor [icon: shield, label: "Loop 2 — Rollback Governor\nLive Soak Mode\nreversibility check"]
  Spike [icon: zap, label: "Simulate Live Spike\nblocks unsafe rollback\nkill-switch"]
  Learn [icon: refresh-cw, label: "Loop 3 — Learn From Incident\nLLM drafts rule from [E#]\nSHADOW → ACTIVE"]
}

// FLOW CONNECTIONS
Switcher > Console, MCP
Switcher > Rovo: plug in later
Console, MCP > StartAudit: ask for a gate / audit
FixVersion, Issues > JiraSearch
Pages, RemoteLinks, TeamGraph > ConfSearch
StartAudit > AsApp: consumer runs the crawl
AsApp > JiraSearch, ConfSearch
JiraSearch, ConfSearch > Normalize
Normalize > Hash
Hash > Ledger: [E#] + hashes stored
Hash > InMemory: items + structured fields
InMemory > R1, R2, R3, R4, R5, R6
R1, R2, R3, R4, R5, R6 > GateRows
GateRows > Overall
GateRows > Ledger: results stored
Overall > Cache: bundle hash lookup
Cache > Haiku: miss → call LLM
Haiku > Sonnet
Sonnet > Opus: opt-in deep audit
Sonnet > StrictJSON: claims need [E#] + quote
Breaker > Haiku: caps calls
StrictJSON > QuoteCheck: claims → verifier
T11 > QuoteCheck: injection must fail here
QuoteCheck > IDCheck > Override > Stale > Ablation
QuoteCheck > Unknown: quote fails → UNKNOWN
Override > Verdict: Stage 2 BLOCKED wins
Ablation > Verdict: verified claims pass
Verdict > Conditional: needs approver + expiry
Verdict > CommitToken: human mints token
CommitToken > Publish, PostBlockers
CommitToken > Ledger: token stored
Drift > Verdict: cited item changed → STALE
Drift > CommitToken: voids pending tokens
Verdict > Governor: shipped release soaks
Governor > Spike: spike the live release
Spike > Learn: incident → draft rule
Learn > InMemory: new rules join Stage 2
```
