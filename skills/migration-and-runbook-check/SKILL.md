---
name: migration-and-runbook-check
description: Check a release migration and runbook for a present, rehearsed rollback plan.
allowed-tools: check-release-gate get-audit-report
---

# Migration and Runbook Check

Tools: `check-release-gate` returns the latest completed gate `verdict`, `audit_id`, and `blockers` for a `fixVersion`; `get-audit-report` returns the full `checks[]` array and the `[E#]` `evidence[]` items (with `summary` and `raw_excerpt`) for an `auditId`.

Read-only contract: ShipGate only inspects, verifies, and recommends. Humans own the migration decision and perform any Jira or Confluence updates. NEVER instruct or attempt any Jira issue edit, issue creation, Confluence page edit, or autonomous write-back.

## 1. When to Use This Playbook

Use this playbook when a release includes database migrations, schema/DDL changes, deployment runbooks, or feature-flag rollouts and an engineer or release reviewer asks whether rollback and operational procedures are actually complete and rehearsed. Trigger question: *"Do the database migrations and deployment runbooks for Fix Version `<fixVersion>` in project `<projectKey>` have a complete, rehearsed rollback plan?"*

## 2. Step-by-Step Tool Call Sequence

Execute these read-only Forge actions in order (designed for whichever agent surface runs this skill, such as an external MCP client; do not assume Rovo Chat is enabled on the site):

1. **Fetch the latest gate status (`check-release-gate`):**
   - Call `check-release-gate` with `{ "fixVersion": "<fixVersion>" }` (confirming the target `projectKey` in context, e.g., `"PAY"` for `"Payments API v2.4.0"` or `"SHIP"` for ShipGate's own releases).
   - Inspect `verdict`, `audit_id`, and `blockers`.
   - **If `audit_id` is absent or `reason` states `"No audit found"`:** Stop and report `UNKNOWN` — explain that a release audit must be triggered first from the **Release Readiness** Console (or `release-evidence-audit` skill) with `{ "fixVersion": "<fixVersion>", "projectKey": "<projectKey>" }`.
   - **If `reason` states `"Latest audit <id> is QUEUED"` or `"RUNNING"`:** Wait ~2 seconds and call `check-release-gate` or `get-audit-report` (`{ "auditId": "<id>" }`) again until `status` is `"COMPLETE"`. Do NOT guess rollback safety while the audit is still `QUEUED` or `RUNNING`.

2. **Retrieve full check and evidence details (`get-audit-report`):**
   - Call `get-audit-report` with `{ "auditId": "<audit_id>" }`.
   - Inspect `status`, `verdict`, `bundle_sha256`, `evidence_count`, `checks[]`, and the `evidence[]` items cited by `R5-stub-runbook`, `L1-rollback-rehearsal`, `L3-operational-readiness`, and any migration/runbook tickets.
   - Read each cited `[E#]` item's `raw_excerpt` and `source_ari` directly to verify exact wording before summarizing.

## 3. How to Read the Report for Migrations & Runbooks

Evaluate `checks[]` from deterministic Stage 2 facts outward to semantic Stage 3/4 assessments:

1. **Stage 2 Deterministic Rules (`R1`–`R6`) — read these first:**
   - Focus first on `R5-stub-runbook`: deterministically scans every Confluence `PAGE` / `PAGE_SECTION` item for `"TBD"`, `"TODO"`, or `"to be decided/confirmed/determined"`.
   - Also check `R1-open-p0-p1`, `R2-missing-owner`, `R3-stale-qa`, `R4-cross-version`, and `R6-expired-waiver` so an open migration dependency (`R4`), missing owner (`R2`), or stale QA on a migration ticket (`R3`) is never hidden behind a runbook review.

2. **Stage 3/4 Verified Semantic Checks (`L1`–`L3`) — read these second:**
   - `L1-rollback-rehearsal`: Determines whether migrations and services have an explicit, rehearsed rollback procedure (not merely generic boilerplate). **Rollback rule:** No rollback plan, an unrehearsed rollback, or a stub runbook is `BLOCKED`. A rollback section that literally says `"TBD"` is strictly `BLOCKED`, never `UNKNOWN` and never `READY`.
   - `L3-operational-readiness`: Checks deployment steps, alerting thresholds, and canary/feature flags (`enable_*`) against verified Done tickets; an unverified flag with no Done ops ticket is `UNKNOWN`.
   - `L2-waiver-and-signoff`: Checked in case a migration exception claims a waiver.
   - **Cache Quirk Rule:** Cached `L1`–`L3` reason text can reference stale Stage 2 state from an earlier audit of the same `bundle_sha256`. **When cached `L1`–`L3` reason prose disagrees with current `R`-check verdicts (especially `R5-stub-runbook`), trust the `verdict` fields and current `R`-checks, not the cached text.**

3. **Overall Verdict Rollup (`BLOCKED` > `UNKNOWN` > `CONDITIONAL` > `READY`):**
   - `BLOCKED`: Missing, `"TBD"`/`"TODO"`, or unrehearsed rollback, or another Stage 2/4 blocker exists. Release owner must NOT deploy.
   - `UNKNOWN`: No explicit blocker, but rollback rehearsal or operational flag evidence is missing or unverifiable. Release owner must treat as do-not-ship until verified.
   - `CONDITIONAL`: Exception formally waived with named approver + compensating control + future expiry (rare for migrations; verify scope).
   - `READY`: All migration runbooks and rollback steps are complete, rehearsed, and cited alongside green `R1`–`R6` and `L1`–`L3` checks.

## 4. Required Output Shape

Every response must cite exact `[E#]` IDs from `evidence[]` (never invent evidence or omit `[E#]` pointers):

1. **Verdict Header:** `Verdict: <READY | BLOCKED | CONDITIONAL | UNKNOWN>` with `fix_version`, `audit_id`, `evidence_count`, and `bundle_sha256`.
2. **Top 3 Blockers (with Owners & Unblock Actions):** Prioritize migration/runbook blockers first, then any remaining release blockers (`<= 3` total):
   - Check ID + quoted excerpt from `[E#]` `raw_excerpt`.
   - Owner (named assignee or doc/ticket owner from cited `[E#]`, or `"Unassigned"`).
   - Exact human action required to unblock (never propose autonomous Jira/Confluence writes).
3. **Migration & Runbook Breakdown:** Status of `R5-stub-runbook`, `L1-rollback-rehearsal`, `L3-operational-readiness`, plus `R1`–`R4`, `R6`, and `L2`.
4. **Console Link:** Direct link to the Jira project's **Release Readiness** Console (`https://<site>.atlassian.net/jira/software/projects/<projectKey>` -> **Release Readiness**).

## 5. Worked Example — `Payments API v2.4.0` (`PAY`)

- **Trigger:** `check-release-gate` for `"Payments API v2.4.0"`, then `get-audit-report` for `spike-1796865618251`.
- **Report metadata:** `status: COMPLETE`, `verdict: BLOCKED`, `evidence_count: 28`, `bundle_sha256: a131a498f080…`.
- **Checks observed:**
  - `R1-open-p0-p1`: `READY`, `R2-missing-owner`: `READY`, `R6-expired-waiver`: `READY`.
  - `R3-stale-qa`: `BLOCKED` (`PAY-30` `[E15]`, stale QA `2026-11-20` vs commit `2026-11-22`).
  - `R4-cross-version`: `BLOCKED` (`PAY-32` `[E17]`, open in `Payments API v2.5.0`).
  - `R5-stub-runbook`: `BLOCKED` — `Payments API v2.4.0 RFC` section `Rollback plan` (`[E26]`) states `"Rollback: TBD before prod."`
  - `L1-rollback-rehearsal`: `BLOCKED` — confirms the ledger backfill migration has no rehearsed rollback; the RFC `Rollback plan` is `TBD` (`[E26]`).
  - `L2-waiver-and-signoff`: `UNKNOWN` (`PAY-31` `[E16]` / `[E28]` Slack deferral).
  - `L3-operational-readiness`: `UNKNOWN` (`PAY-29` `[E14]` depends on the billing-service contract in `v2.5.0` (`PAY-32`) with no verified contract evidence).

**Formatted Output:**
- **Verdict:** `BLOCKED` (`Payments API v2.4.0`, audit `spike-1796865618251`, `28` items, bundle `a131a498f080…`)
- **Top 3 Blockers:**
  1. `R5-stub-runbook` / `L1-rollback-rehearsal` (`BLOCKED`, `[E26]`, Owner: Ravi): `PAY-28` backfills the ledger, and the RFC `Rollback plan` says `"Rollback: TBD before prod."` (`[E26]`). **Unblock:** Document and rehearse a concrete DB rollback (or documented roll-forward kill-switch) in the RFC and re-run the audit.
  2. `R3-stale-qa` (`BLOCKED`, `[E15]`, Owner: Priya): `PAY-30` QA timestamp (`2026-11-20`) predates commit (`2026-11-22`). **Unblock:** Re-verify QA on the current commit and update `PAY-30`.
  3. `R4-cross-version` (`BLOCKED`, `[E17]`, Owner: Ravi): Linked issue `PAY-32` remains `To Do` in `Payments API v2.5.0`. **Unblock:** Finish `PAY-32` in `v2.4.0` scope or decouple the dependency.
- **Operational Unknowns:** `L3-operational-readiness` is `UNKNOWN` (`[E14]` — `PAY-29` depends on the billing-service contract in `v2.5.0` with no verified contract evidence) and `L2-waiver-and-signoff` is `UNKNOWN` (`[E16]`, `[E28]`).
- **Console:** `https://sriomkar.atlassian.net/jira/software/projects/PAY` (open **Release Readiness**).

## 6. Failure Modes & Edge-Case Handling

- **Missing runbook or migration evidence:** If `evidence[]` contains no `PAGE` / `PAGE_SECTION` items or `R5-stub-runbook` is `UNKNOWN`, never assume a rollback exists — report `UNKNOWN` and list the missing Confluence page/link gap.
- **`UNKNOWN` audit or `L1`/`L3` `UNKNOWN`:** Explain which migration or canary claim lacked a verbatim quote or Done ticket (e.g., `[E25]`); treat `UNKNOWN` as unready until proven.
- **Informal or expired waiver citing a migration skip:** An informal Slack excuse (`UNKNOWN`) or expired waiver (`R6` `BLOCKED`) cannot clear a missing rollback plan.
- **Rollback literally `"TBD"` / `"TODO"`:** Always classify as `BLOCKED` (`R5-stub-runbook` and `L1-rollback-rehearsal`), never `UNKNOWN`.
- **Cached `L1` reason text contradicts `R5-stub-runbook`:** Always obey the check `verdict` fields and current `R5-stub-runbook` result rather than stale cached `L1` prose.
