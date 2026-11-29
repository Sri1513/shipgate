---
name: release-evidence-audit
description: Audit a Fix Version and return a cited READY / BLOCKED / CONDITIONAL / UNKNOWN verdict.
allowed-tools: check-release-gate get-audit-report start-release-audit
---

# Release Evidence Audit (spike stub)

Tools: `start-release-audit` enqueues the audit; `get-audit-report` returns the verified report; `check-release-gate` gives a quick read-only verdict.

1. Call `start-release-audit` with the Fix Version, then `get-audit-report` for the result.
2. Every claim must cite an evidence ID `[E#]` from the report. Missing, stale, or inaccessible evidence means UNKNOWN or BLOCKED — never invent a reassuring summary.
3. Return the verdict, the top blockers with owners, and the exact action that unblocks each one.

Full playbook lands in Sprint 2 (SHIP-24).
