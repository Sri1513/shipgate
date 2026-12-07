# ShipGate Live — Architecture only (Eraser.io diagram-as-code)

**Built 2026-11-30 from the merged final plan** (`final-plan.md`) + ShipGate Live upgrade.
Architecture only — no demo storyboard, no guard principles, no actors. The full
12-group diagram (with demo, guards, who) lives at `shipgate-eraser-diagram.md`.
Paste the code block below into Eraser.io (diagram.new → paste).

```eraser
title ShipGate Live — Architecture
direction right

// 1. INPUTS — what the gate reads
Inputs [color: blue] {
  FixVersion [icon: git-branch, label: "Jira Fix Version\nIssues in the version\n+ linked issues, depth ≤2\nCap 150 issues"]
  Confluence [icon: book-open, label: "Confluence docs\nRunbooks · RFCs · test pages\nCap 25 pages\nHeading-split sections"]
  TeamGraph [icon: layers, label: "Teamwork Graph\nUnlinked runbooks + docs\nSaved Cypher customQuery"]
  Alerts [icon: bell, label: "Live alerts (Loop 2)\nForge webtrigger ingest\nCanary / error payloads"]
}

// 2. STAGE 1 — deterministic crawler + [E#] registry
Stage1 [color: teal] {
  Consumer [icon: refresh-cw, label: "audit-orchestrator-consumer\nAsync event · Queue\naudit-orchestrator\nReads via api.asApp()\nPOST /rest/api/3/search/jql"]
  Crawler [icon: search, label: "crawlFixVersion()\nJQL: project + fixVersion\nConfluence CQL via search\n+ expand=body.storage"]
  EvidenceReg [icon: table, label: "[E#] evidence registry\nSequential labels E1…E28\nSHA-256 per item\nBundle hash over all items\nFull text NOT stored —\nhash commits to content"]
}

// 3. STAGE 2 — deterministic rule engine, zero LLM
Stage2 [color: orange] {
  Rules [icon: filter, label: "Stage 2 rule engine\nZERO LLM\nUnresolved P0/P1 · missing owners\nStale QA (qa_verified_at <\nlast_commit_at) · cross-version deps\nExpired waivers · stub runbooks"]
}

// 4. STAGE 3 — scoped @forge/llm
Stage3 [color: orange] {
  Haiku [icon: zap, label: "Haiku 5-5\nPer-artifact extraction\n$0.50 / $2.50 per 1M tok"]
  Sonnet [icon: zap, label: "Sonnet 5-5\nCross-artifact synthesis\n$2 / $10 per 1M tok"]
  Opus [icon: zap, label: "Opus 5-5 — opt-in only\n'Deep Compliance Audit'\n$4 / $20 per 1M tok"]
  Budget [icon: clock, label: "Circuit-breaker (Day 1)\nCache-first on bundle_sha256\nCap LLM calls per audit\nNo auto-retry on billing errors"]
}

// 5. STAGE 4 — fail-closed forensic verifier
Stage4 [color: red] {
  Verifier [icon: shield, label: "Forensic verifier\nID validation · exact-substring\nquote check · staleness check\nStrict P0 ablation re-check\nMechanical override:\nStage 2 BLOCKED beats LLM READY\nUnbacked claim → UNKNOWN"]
}

// 6. STORAGE — Forge SQL ledger + KVS policy packs
Storage [color: purple] {
  Ledger [icon: database, label: "Forge SQL — shipgate-ledger\n(engine: mysql, no foreign keys)\nJSON payloads stored as TEXT\nDAL escapes every value"]
  Audits [icon: table, label: "audits\nQUEUED · RUNNING · COMPLETE\nFAILED · bundle_sha256"]
  Evidence [icon: table, label: "evidence_items\n[E#] · source_ari · sha256\nSummary label only"]
  GateResults [icon: table, label: "gate_results\nREADY · BLOCKED\nCONDITIONAL · UNKNOWN"]
  Waivers [icon: table, label: "waivers\nNamed approver + control\n+ expiry · nightly expiry job"]
  CommitTokens [icon: lock, label: "commit_tokens\nSingle-use · bound to\nbundle_sha256 · minted by\na human click"]
  SoakEvents [icon: table, label: "deploy_soak_events\nSOAKING · SPIKE_DETECTED\nROLLBACK_BLOCKED · MITIGATING\nVERIFIED_HEALTHY"]
  CustomRules [icon: table, label: "custom_rules\nDRAFT · SHADOW\nACTIVE_BLOCKING · DEPRECATED\nTrue / false positives tracked"]
  PolicyPacks [icon: book-open, label: "KVS policy packs\nStandard Cloud Service\nGenAI/LLM Feature Release"]
}

// 7. LIVE LOOPS — Loop 2 governor + Loop 3 rule engine
LiveLoops [color: yellow] {
  Soak [icon: eye, label: "Live Soak Mode (Loop 2)\nShipped audit keeps soaking\nDual-Gate Soak Check\n(LLM-free) before\nVERIFIED_HEALTHY"]
  Reversibility [icon: shield, label: "reversibilityEngine\nSAFE_TO_ROLLBACK vs\nROLL_FORWARD_ONLY\nFrom the stored [E#] manifest\nBlocks destructive shortcuts"]
  Spike [icon: zap, label: "'Simulate Live Production Spike'\n1-click Console button"]
  RuleStudio [icon: edit-3, label: "Rule Studio UI tab (Loop 3)\nCreate rules at runtime\nNo redeploy · DSL or\nscoped semantic (@forge/llm)"]
  Learn [icon: refresh-cw, label: "'Learn From Incident'\n@forge/llm drafts a candidate\nrule citing postmortem [E#]\nReplays in SHADOW against\nstored audit bundles"]
  Shadow [icon: eye, label: "SHADOW replay\nTracks true / false positives\nPromote to ACTIVE_BLOCKING\nonly on human Commit-Time\napproval · high FP auto-demotes"]
}

// 8. SURFACES — where the verdict lands
Surfaces [color: green] {
  Console [icon: chrome, label: "Release Readiness Console\njira:projectPage · Fix Version\nselector · Forensic Trace drawer\nWaiver modal · 1-click seeder\n2-sec polling of audits.status"]
  RovoChat [icon: message-circle, label: "Rovo Chat\nVerdict badge + top 3 blockers\n+ deep link"]
  IssuePanel [icon: check-square, label: "jira:issuePanel\nReadiness on the issue"]
  Macro [icon: file-text, label: "Confluence macro\n+ contentBylineItem badge\nGo / No-Go page"]
  MCP [icon: server, label: "rovo:mcp — ShipGate MCP\nmcp.atlassian.com/forge/<app-uuid>\n4 tools: get_audit_report\ncheck_release_gate\ninspect_evidence_item\nvalidate_remediation_action"]
  WriteBack [icon: lock, label: "Commit-time write-back\ncommit_token required\nPublish Go/No-Go page\nPost Jira blockers · log waivers"]
}

// FLOW CONNECTIONS
FixVersion, Confluence > Crawler: Read via asApp()
TeamGraph > Crawler: Unlinked runbooks
Crawler > EvidenceReg: [E#] items + SHA-256
EvidenceReg > Rules: Deterministic checks
EvidenceReg > Haiku: Per-artifact extraction
Haiku > Sonnet: Synthesis
Sonnet > Verifier: Claims + verbatim quotes
Rules > Verifier: BLOCKED beats LLM READY
Budget > Haiku: Cache-first + caps
Verifier > GateResults: Final verdict
Consumer > Audits: QUEUED → RUNNING → COMPLETE
Crawler > Audits: bundle_sha256
EvidenceReg > Evidence: Persist items
Rules > GateResults: Rule verdicts
Waivers > Rules: Expiry check
PolicyPacks > Rules: Policy thresholds
GateResults > Console: Verdict badge + blockers
GateResults > RovoChat: Badge + top 3 blockers
GateResults > MCP: check_release_gate
Console > CommitTokens: Human click mints token
CommitTokens > WriteBack: Single-use, bundle-bound
WriteBack > Macro: Publish Go/No-Go page
WriteBack > FixVersion: Post blockers on issues
GateResults > Soak: Shipped audit soaks
Alerts > Soak: Canary / error payloads
Spike > Reversibility: Test the rollback
Reversibility > SoakEvents: Verdict logged
Soak > Reversibility: Dual-Gate check
Learn > CustomRules: Candidate rule (DRAFT)
CustomRules > Shadow: Replay vs stored bundles
Shadow > CustomRules: Promote / demote
CustomRules > Rules: ACTIVE_BLOCKING rules run
```
