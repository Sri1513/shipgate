# ShipGate Live — Eraser.io diagram-as-code

**Built 2026-11-30 from the merged final plan** (`final-plan.md`, Nov 25) + the ShipGate Live
upgrade (Nov 28) + live build state. Paste the code block below into Eraser.io
(diagram.new → paste) — it renders as-is. Same format as the DE Job Intelligence
diagram (`goals/de-job-intelligence-application-brain-integration/files/de-job-intelligence-eraser-diagram.md`).

## Build state at drawing time (Nov 30)
- Sprint 1 (Nov 28–Dec 3): SHIP-6, 7, 9–13, 17 Done in Jira; SHIP-18 crawler **verified**
  (28 evidence items, bundle `9728ec9f…`) but the commit is still owed; SHIP-19 rule
  engine + SHIP-20 seeder left; SHIP-8 (Rovo agent/skill) blocked — Rovo Chat still
  absent on the dev site, re-check owed.
- Deployed: v2.5.0 (development) on sriomkar.atlassian.net; repo Sri1513/shipgate.
- Loops 2 + 3 land in Sprint 3 (Dec 11–17); the diagram draws them as designed, not
  as built yet.
- Track: Software Teams. Bonuses: Best Agents (`rovo:agent`) + Best MCP (`rovo:mcp`).

## Icon honesty note
Icons are Lucide names, reused from the verified DEJI diagram where they match.
Two deliberate choices: Forge SQL uses `database`, NOT `postgresql` — Forge SQL runs
the MySQL engine, so the Postgres logo would be wrong. The crawler uses `search`
(it searches Jira/Confluence), not a generic glyph. If any icon fails to render in
Eraser, swap it for the nearest Lucide name with the same meaning.

```eraser
title ShipGate Live — Evidence-Grounded Release Readiness
direction right

// 1. WHO — a human decides; the app only recommends
Who [color: blue] {
  Owner [icon: user, label: "Release owner\nPicks a Fix Version\nMakes the go / no-go call"]
  RovoAgent [icon: cpu, label: "ShipGate Reviewer\nRovo agent (rovo:agent)\nCites [E#] evidence only\nNever invents"]
  ExtAgents [icon: terminal, label: "External agents\nClaude Code · Cursor · Rovo Dev\nMust clear proposals via MCP\nVerdict only, executes nothing"]
}

// 2. INPUTS — what the gate reads
Inputs [color: blue] {
  FixVersion [icon: git-branch, label: "Jira Fix Version\nIssues in the version\n+ linked issues, depth ≤2\nCap 150 issues"]
  Confluence [icon: book-open, label: "Confluence docs\nRunbooks · RFCs · test pages\nCap 25 pages\nHeading-split sections"]
  TeamGraph [icon: layers, label: "Teamwork Graph\nUnlinked runbooks + docs\nSaved Cypher customQuery\nCurated queries proven"]
  Alerts [icon: bell, label: "Live alerts (Loop 2)\nForge webtrigger ingest\nCanary / error payloads\n+ 'Simulate Spike' button"]
}

// 3. STAGE 1 — deterministic crawler + [E#] registry
Stage1 [color: teal] {
  Consumer [icon: refresh-cw, label: "audit-orchestrator-consumer\nAsync event · Queue\naudit-orchestrator\nReads via api.asApp()\nPOST /rest/api/3/search/jql"]
  Crawler [icon: search, label: "crawlFixVersion()\nJQL: project + fixVersion\nConfluence CQL via search\n+ expand=body.storage"]
  EvidenceReg [icon: table, label: "[E#] evidence registry\nSequential labels E1…E28\nSHA-256 per item\nBundle hash over all items\nFull text NOT stored —\nhash commits to content"]
}

// 4. STAGE 2 — deterministic rule engine, zero LLM
Stage2 [color: orange] {
  Rules [icon: filter, label: "Stage 2 rule engine\nZERO LLM\nUnresolved P0/P1 · missing owners\nStale QA (qa_verified_at <\nlast_commit_at) · cross-version deps\nExpired waivers · stub runbooks"]
}

// 5. STAGE 3 — scoped @forge/llm
Stage3 [color: orange] {
  Haiku [icon: zap, label: "Haiku 5-5\nPer-artifact extraction\n$0.50 / $2.50 per 1M tok"]
  Sonnet [icon: zap, label: "Sonnet 5-5\nCross-artifact synthesis\n$2 / $10 per 1M tok"]
  Opus [icon: zap, label: "Opus 5-5 — opt-in only\n'Deep Compliance Audit'\n$4 / $20 per 1M tok"]
  Budget [icon: clock, label: "Circuit-breaker (Day 1)\nCache-first on bundle_sha256\nCap LLM calls per audit\nNo auto-retry on billing errors"]
}

// 6. STAGE 4 — fail-closed forensic verifier
Stage4 [color: red] {
  Verifier [icon: shield, label: "Forensic verifier\nID validation · exact-substring\nquote check · staleness check\nStrict P0 ablation re-check\nMechanical override:\nStage 2 BLOCKED beats LLM READY\nUnbacked claim → UNKNOWN"]
}

// 7. STORAGE — Forge SQL ledger + KVS policy packs
Storage [color: purple] {
  Ledger [icon: database, label: "Forge SQL — shipgate-ledger\n(engine: mysql, no foreign keys)\nJSON payloads stored as TEXT\nDAL escapes every value\n(sql.executeRaw has no binding)"]
  Audits [icon: table, label: "audits\nQUEUED · RUNNING · COMPLETE\nFAILED · bundle_sha256"]
  Evidence [icon: table, label: "evidence_items\n[E#] · source_ari · sha256\nSummary label only"]
  GateResults [icon: table, label: "gate_results\nREADY · BLOCKED\nCONDITIONAL · UNKNOWN"]
  Waivers [icon: table, label: "waivers\nNamed approver + control\n+ expiry · nightly expiry job"]
  CommitTokens [icon: lock, label: "commit_tokens\nSingle-use · bound to\nbundle_sha256 · minted by\na human click"]
  SoakEvents [icon: table, label: "deploy_soak_events\nSOAKING · SPIKE_DETECTED\nROLLBACK_BLOCKED · MITIGATING\nVERIFIED_HEALTHY"]
  CustomRules [icon: table, label: "custom_rules\nDRAFT · SHADOW\nACTIVE_BLOCKING · DEPRECATED\nTrue / false positives tracked"]
  PolicyPacks [icon: book-open, label: "KVS policy packs\nStandard Cloud Service\nGenAI/LLM Feature Release"]
}

// 8. LOOP 2 — real-time post-deploy rollback governor
Loop2 [color: yellow] {
  Soak [icon: eye, label: "Live Soak Mode\nShipped audit keeps soaking\nDual-Gate Soak Check\n(LLM-free) before\nVERIFIED_HEALTHY"]
  Reversibility [icon: shield, label: "reversibilityEngine\nSAFE_TO_ROLLBACK vs\nROLL_FORWARD_ONLY\nFrom the stored [E#] manifest\nBlocks destructive shortcuts"]
  Spike [icon: zap, label: "'Simulate Live Production Spike'\n1-click Console button\nJudges test incident response\nwith no external monitoring"]
}

// 9. LOOP 3 — self-evolving rule engine
Loop3 [color: yellow] {
  RuleStudio [icon: edit-3, label: "Rule Studio UI tab\nCreate rules at runtime\nNo redeploy\nDeterministic DSL or\nscoped semantic (@forge/llm)"]
  Learn [icon: refresh-cw, label: "'Learn From Incident'\n@forge/llm drafts a candidate\nrule citing postmortem [E#]\nReplays in SHADOW against\nstored audit bundles"]
  Shadow [icon: eye, label: "SHADOW replay\nTracks true / false positives\nPromote to ACTIVE_BLOCKING\nonly on human Commit-Time\napproval · high FP auto-demotes"]
}

// 10. SURFACES — where the verdict lands
Surfaces [color: green] {
  Console [icon: chrome, label: "Release Readiness Console\njira:projectPage · Fix Version\nselector · Forensic Trace drawer\nWaiver modal · 1-click seeder\n2-sec polling of audits.status"]
  RovoChat [icon: message-circle, label: "Rovo Chat\nVerdict badge + top 3 blockers\n+ deep link\nRovo still absent on dev site\nRe-check owed"]
  IssuePanel [icon: check-square, label: "jira:issuePanel\nReadiness on the issue"]
  Macro [icon: file-text, label: "Confluence macro\n+ contentBylineItem badge\nGo / No-Go page"]
  MCP [icon: server, label: "rovo:mcp — ShipGate MCP\nmcp.atlassian.com/forge/<app-uuid>\n4 tools: get_audit_report\ncheck_release_gate\ninspect_evidence_item\nvalidate_remediation_action"]
  WriteBack [icon: lock, label: "Commit-time write-back\ncommit_token required\nPublish Go/No-Go page\nPost Jira blockers · log waivers"]
}

// 11. GUARDS — the honesty rules
Guards [color: gray] {
  NeverApproves [icon: eye, label: "The app NEVER approves\na release — it recommends\nA human makes the call"]
  Drift [icon: alert-triangle, label: "Drift invalidation\nTrigger on issue/page edits\nCited items → STALE\nPending commit_tokens die"]
  PartialVis [icon: eye, label: "Partial Visibility Notice\nShown when running under\nnon-admin permissions"]
}

// 12. DEMO — Payments API v2.4.0 (under 5 min)
Demo [color: teal] {
  Seed [icon: file-text, label: "Seeded release\nPayments API v2.4.0\n15 Jira issues\n3 Confluence pages\n6 planted failure modes"]
  Verdict [icon: check-square, label: "Verdict: NO-GO\nPAY-418 BLOCKED — stale QA\nPAY-412 BLOCKED — missing\nDB rollback (unlinked RFC,\nrollback section 'TBD')\nPAY-420 UNKNOWN — unverified\nsecurity waiver"]
  Finale [icon: zap, label: "Final 45 seconds\nSimulate Spike → ShipGate\nblocks the unsafe rollback\n(PAY-412) → kill-switch →\nLearn From Incident → new\nSHADOW guardrail"]
}

// FLOW CONNECTIONS
Owner > Console: Picks Fix Version, starts audit
RovoAgent > MCP: Calls shared actions
ExtAgents > MCP: Clear proposals (verdict only)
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
Drift > Evidence: Cited items → STALE
Drift > CommitTokens: Pending tokens die
GateResults > Soak: Shipped audit soaks
Alerts > Soak: Canary / error payloads
Spike > Reversibility: Test the rollback
Reversibility > SoakEvents: Verdict logged
Soak > Reversibility: Dual-Gate check
Learn > CustomRules: Candidate rule (DRAFT)
CustomRules > Shadow: Replay vs stored bundles
Shadow > CustomRules: Promote / demote
CustomRules > Rules: ACTIVE_BLOCKING rules run
Seed > Crawler: Demo input
Verdict > Console: NO-GO shown in Console
Finale > Spike: Live demo climax
NeverApproves > Owner: Human decides
```
