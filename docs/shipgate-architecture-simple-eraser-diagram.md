# ShipGate Live — Architecture, simplified (Eraser.io diagram-as-code)

**Built 2026-11-30.** The one-glance version of `shipgate-architecture-eraser-diagram.md`:
same story, 5 groups, 14 nodes, main flow only. Paste the code block below into
Eraser.io (diagram.new → paste).

```eraser
title ShipGate Live — Architecture (Simplified)
direction right

// 1. INPUTS — what the gate reads
Inputs [color: blue] {
  FixVersion [icon: git-branch, label: "Jira Fix Version"]
  Confluence [icon: book-open, label: "Confluence docs"]
  TeamGraph [icon: layers, label: "Teamwork Graph"]
}

// 2. THE GATE — 5 stages, one pipeline
Pipeline [color: teal] {
  Crawl [icon: search, label: "1. Crawl\n[E#] evidence registry\nSHA-256 per item"]
  Rules [icon: filter, label: "2. Rule engine\nZero LLM"]
  LLM [icon: zap, label: "3. @forge/llm\nHaiku → Sonnet\nOpus opt-in"]
  Verify [icon: shield, label: "4. Verifier\nFail-closed\nBLOCKED beats READY"]
  Verdict [icon: check-square, label: "5. Verdict\nREADY · BLOCKED\nCONDITIONAL · UNKNOWN"]
}

// 3. STORAGE — the ledger
Storage [color: purple] {
  Ledger [icon: database, label: "Forge SQL ledger\n7 tables · bundle hashes"]
  Tokens [icon: lock, label: "commit_token\nSingle-use · human click"]
}

// 4. LIVE LOOPS — after the release ships
LiveLoops [color: yellow] {
  Governor [icon: shield, label: "Rollback Governor\nSoak mode · blocks unsafe\nrollbacks"]
  Learn [icon: refresh-cw, label: "Self-evolving rules\nLearn from incident\nSHADOW → ACTIVE"]
}

// 5. SURFACES — where the verdict lands
Surfaces [color: green] {
  Console [icon: chrome, label: "Console\nJira project page"]
  Rovo [icon: message-circle, label: "Rovo Chat\nVerdict + blockers"]
  MCP [icon: server, label: "rovo:mcp\n4 tools"]
}

// FLOW CONNECTIONS
FixVersion, Confluence, TeamGraph > Crawl
Crawl > Rules > LLM > Verify > Verdict
Rules > Verdict: BLOCKED beats READY
Crawl > Ledger: [E#] + hashes
Verdict > Ledger: Store result
Verdict > Console, Rovo, MCP
Console > Tokens: Human mints token
Verdict > Governor: Shipped release soaks
Governor > Learn: Incidents teach rules
Learn > Rules: New ACTIVE rules
```
