---
name: migration-and-runbook-check
description: Check a release migration and runbook for a present, rehearsed rollback plan.
allowed-tools: check-release-gate get-audit-report
---

# Migration and Runbook Check (spike stub)

Tools: `check-release-gate` returns the gate verdict and migration evidence; `get-audit-report` returns the full verified report.

1. Call `check-release-gate` for the Fix Version and read the migration evidence in the report.
2. A migration with no rollback plan, an unrehearsed rollback, or a stub runbook is BLOCKED. A rollback section that literally says "TBD" is BLOCKED, not UNKNOWN.
3. Name the owner of the missing rollback or runbook and the exact step that unblocks it.

Full playbook lands in Sprint 2 (SHIP-24).
