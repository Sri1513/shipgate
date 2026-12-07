# ShipGate Live — How It Works (Eraser.io diagram-as-code)

**Built 2026-12-01.** The mid-level version of the 6-node "How It Works"
image: same chain, each step with its one most important detail, plus the
ledger. (The 45-node version is
`shipgate-how-it-works-detailed-eraser-diagram.md` — keep this one for the
one-glance view.) Paste the code block below into Eraser.io (diagram.new →
paste).

**Status honesty:** Stages 1–2 are verified live; Stages 3–4 are Sprint 2
(SHIP-21/22, not built yet). Rovo is pending; MCP is the active agent.

```eraser
title ShipGate Live — How It Works
direction right

// 1. WHAT IT READS
Inputs [color: blue] {
  FixVersion [icon: git-branch, label: "Jira Fix Version\nPayments API v2.4.0"]
  Docs [icon: book-open, label: "Confluence docs\nRFC · Test plan · Runbook"]
}

// 2. STEP 1 — CRAWL
Step1 [color: teal] {
  Crawl [icon: search, label: "1. Crawl\n[E#] evidence\nSHA-256 per item"]
  CrawlHow [icon: key, label: "async consumer\nasApp reads · caps\n150 issues · 25 pages"]
}

// 3. STEP 2 — RULES
Step2 [color: orange] {
  Rules [icon: filter, label: "2. Rules\nZero LLM"]
  RulesHow [icon: list, label: "6 checks R1–R6\nin-memory · 1 row\nper check"]
}

// 4. STEP 3 — LLM
Step3 [color: purple] {
  LLM [icon: zap, label: "3. @forge/llm\nHaiku → Sonnet"]
  LLMHow [icon: code, label: "Opus opt-in\nmust cite [E#]\n+ verbatim quote"]
}

// 5. STEP 4 — VERIFIER
Step4 [color: red] {
  Verify [icon: shield, label: "4. Verifier\nFail-closed"]
  VerifyHow [icon: check-square, label: "quote check\nBLOCKED beats READY\nunbacked → UNKNOWN"]
}

// 6. STEP 5 — VERDICT
Step5 [color: green] {
  Verdict [icon: check-square, label: "5. Verdict\nREADY · BLOCKED\nCONDITIONAL · UNKNOWN"]
  VerdictHow [icon: lock, label: "commit_token\nsingle-use · human click\nGo/No-Go page"]
}

// 7. THE LEDGER
Storage [color: purple] {
  Ledger [icon: database, label: "Forge SQL ledger\n7 tables · bundle hashes"]
}

// FLOW CONNECTIONS
FixVersion, Docs > Crawl
Crawl > Rules > LLM > Verify > Verdict
Crawl > CrawlHow
Rules > RulesHow
LLM > LLMHow
Verify > VerifyHow
Verdict > VerdictHow
Crawl > Ledger: [E#] + hashes stored
Verdict > Ledger: verdict stored
```
