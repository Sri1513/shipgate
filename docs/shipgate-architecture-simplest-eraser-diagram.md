# ShipGate Live — Architecture, simplest (Eraser.io diagram-as-code)

**Built 2026-11-30.** The bare-essence version: one group, six nodes, one chain.
The fuller versions live at `shipgate-architecture-simple-eraser-diagram.md`
(5 groups) and `shipgate-architecture-eraser-diagram.md` (8 groups).
Paste the code block below into Eraser.io (diagram.new → paste).

```eraser
title ShipGate Live — How It Works
direction right

ShipGate [color: blue] {
  FixVersion [icon: git-branch, label: "Jira Fix Version\n+ Confluence docs"]
  Crawl [icon: search, label: "Crawl\n[E#] evidence\nSHA-256"]
  Rules [icon: filter, label: "Rules\nZero LLM"]
  LLM [icon: zap, label: "@forge/llm\nHaiku → Sonnet"]
  Verify [icon: shield, label: "Verifier\nFail-closed"]
  Verdict [icon: check-square, label: "Verdict\nREADY · BLOCKED\nCONDITIONAL · UNKNOWN"]
}

FixVersion > Crawl > Rules > LLM > Verify > Verdict
```
