---
name: exception-and-signoff-gate
description: Verify release waivers count only if written, current, and in scope.
allowed-tools: check-release-gate get-audit-report
---

# Exception and Signoff Gate (spike stub)

Tools: `check-release-gate` returns the gate verdict and waiver evidence; `get-audit-report` returns the full verified report.

1. Call `check-release-gate` for the Fix Version and read the waiver evidence in the report.
2. An informal waiver ("someone said fine in chat") is UNKNOWN, not approved. An expired waiver is BLOCKED until renewed.
3. Name the approver needed and the exact signoff that unblocks it.

Full playbook lands in Sprint 2 (SHIP-24).
