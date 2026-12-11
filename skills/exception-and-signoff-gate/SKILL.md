---
name: exception-and-signoff-gate
description: Verify release waivers count only if written, current, and in scope.
allowed-tools: check-release-gate get-audit-report
---

# Exception and Signoff Gate

Tools: `check-release-gate` returns the latest completed gate `verdict`, `audit_id`, and `blockers` for a `fixVersion`; `get-audit-report` returns the full `checks[]` list and `[E#]` `evidence[]` items (with `summary` and `raw_excerpt`) for an `auditId`.

Read-only contract: ShipGate only verifies and surfaces waiver/sign-off gaps. The human approver and release owner decide whether to grant a formal exception or update Jira/Confluence. NEVER instruct or attempt any Jira comment, issue edit, issue creation, Confluence edit, waiver approval, or autonomous write-back.

## 1. When to Use This Playbook

Use this playbook when a team claims an exception, security deferral, pen-test waiver, or QA sign-off allows a Fix Version to ship despite open risks. Trigger question: *"Are the release waivers, security deferrals, and QA sign-offs for Fix Version `<fixVersion>` in project `<projectKey>` formally written, current, and in scope?"*

## 2. Step-by-Step Tool Call Sequence

Execute these read-only Forge actions in order (designed for whichever agent surface runs this skill, such as an external MCP client; do not assume Rovo Chat is enabled on the site):

1. **Fetch the current gate state (`check-release-gate`):**
   - Call `check-release-gate` with `{ "fixVersion": "<fixVersion>" }` (keeping `<projectKey>` explicit in context, e.g., `"PAY"` for `"Payments API v2.4.0"` or `"SHIP"` for ShipGate's own releases).
   - Inspect `verdict`, `audit_id`, and `blockers`.
   - **If no `audit_id` is returned or `reason` states `"No audit found"`:** Stop and report `UNKNOWN` — inform the user that a full audit must first be started from the **Release Readiness** Console (or `release-evidence-audit` skill) with `{ "fixVersion": "<fixVersion>", "projectKey": "<projectKey>" }`.
   - **If `reason` states `"Latest audit <id> is QUEUED"` or `"RUNNING"`:** Wait ~2 seconds and call `check-release-gate` or `get-audit-report` (`{ "auditId": "<id>" }`) until `status` reaches `"COMPLETE"`. Never treat a `QUEUED` or `RUNNING` audit as approved.

2. **Inspect full sign-off and waiver evidence (`get-audit-report`):**
   - Call `get-audit-report` with `{ "auditId": "<audit_id>" }`.
   - Review `status`, `verdict`, `bundle_sha256`, `evidence_count`, `checks[]`, and every `[E#]` item in `evidence[]` referenced by `R6-expired-waiver`, `R3-stale-qa`, and `L2-waiver-and-signoff` (plus any other blocking checks `R1`, `R2`, `R4`, `R5`, `L1`, `L3`).

## 3. How to Read the Report for Waivers & Sign-Offs

Read `checks[]` in deterministic-first order before interpreting waiver prose:

1. **Stage 2 Deterministic Rules (`R1`–`R6`) — read these first:**
   - `R6-expired-waiver`: Checks whether any `ACTIVE` waiver in Forge SQL has passed its `expires_at` timestamp. An expired waiver is strictly `BLOCKED` until renewed or the underlying issue is fixed.
   - `R3-stale-qa`: Checks whether any Done issue has `Last commit` after `QA verified` (`BLOCKED`) or lacks QA/commit timestamps (`UNKNOWN`).
   - Also check `R1-open-p0-p1`, `R2-missing-owner`, `R4-cross-version`, and `R5-stub-runbook` so a valid waiver on one item never masks unrelated blockers (e.g., a `"TBD"` rollback or cross-version dependency).

2. **Stage 3/4 Verified Semantic Checks (`L1`–`L3`) — read these second:**
   - `L2-waiver-and-signoff`: Evaluates written exception/sign-off claims across issues and Confluence pages using verified `[E#]` quotes:
     - **Informal approval** (Slack/chat mentions, `"someone said fine"`, `"deferred per Slack"` with no formal record/approver/expiry) = `UNKNOWN`, NEVER `READY` and NEVER approved.
     - **Expired waiver** = `BLOCKED` until formally renewed or remediated.
     - **Valid time-boxed waiver** (named human approver + compensating control + future expiry date) = `CONDITIONAL`.
     - **Formal, current sign-off with zero unverified exceptions** = `READY`.
   - Also read `L1-rollback-rehearsal` and `L3-operational-readiness` so all release risks remain visible.
   - **Cache Quirk Rule:** Cached `L1`–`L3` reason text can reference stale Stage 2 state from an earlier audit on the same `bundle_sha256`. **When cached `L1`–`L3` reason prose disagrees with current `R`-check verdicts (`R1`–`R6`), trust the `verdict` fields and current `R`-checks, not the cached text.**

3. **Overall Verdict Rollup (`BLOCKED` > `UNKNOWN` > `CONDITIONAL` > `READY`):**
   - `BLOCKED`: Expired waiver (`R6`), stale QA (`R3`), or another active blocker (`R1`, `R2`, `R4`, `R5`, `L1`). Do NOT ship.
   - `UNKNOWN`: Informal Slack/chat waiver (`L2`) or missing QA timestamps/evidence. Treat as unapproved (`do not ship`) until formalized or proven.
   - `CONDITIONAL`: Only when zero `BLOCKED` or `UNKNOWN` checks remain and every remaining exception is covered by a valid, non-expired time-boxed waiver (named approver + compensating control + future expiry).
   - `READY`: All `R1`–`R6` and `L1`–`L3` checks pass with formal sign-off and current QA.

## 4. Required Output Shape

Every response must cite exact `[E#]` IDs from `evidence[]` (never invent approvals or omit citations):

1. **Verdict Header:** `Verdict: <READY | BLOCKED | CONDITIONAL | UNKNOWN>` with `fix_version`, `audit_id`, `evidence_count`, and `bundle_sha256`.
2. **Top 3 Blockers (with Owners & Unblock Actions):** List up to 3 blockers/unverified exceptions prioritized by `BLOCKED` then `UNKNOWN`:
   - Check ID + quoted excerpt from `[E#]` `raw_excerpt`.
   - Owner / required human approver (from cited `[E#]` or `"Unassigned"`).
   - Exact human action that resolves or formalizes it (never instruct ShipGate to write back).
3. **Waiver & Sign-Off Summary:** Explicit states for `R6-expired-waiver`, `R3-stale-qa`, `L2-waiver-and-signoff`, plus `R1`/`R2`/`R4`/`R5`/`L1`/`L3`.
4. **Console Link:** Direct link to the Jira project's **Release Readiness** Console (`https://<site>.atlassian.net/jira/software/projects/<projectKey>` -> **Release Readiness**).

## 5. Worked Example — `Payments API v2.4.0` (`PAY`)

- **Trigger:** `check-release-gate` for `"Payments API v2.4.0"`, then `get-audit-report` for `spike-1796865618251`.
- **Report metadata:** `status: COMPLETE`, `verdict: BLOCKED`, `evidence_count: 28`, `bundle_sha256: a131a498f080…`.
- **Checks observed:**
  - `R6-expired-waiver`: `READY` (no expired active waivers in Forge SQL).
  - `R3-stale-qa`: `BLOCKED` — `PAY-30` (`[E15]`) has `QA verified: 2026-11-20` before `Last commit: 2026-11-22`.
  - `L2-waiver-and-signoff`: `UNKNOWN` — `PAY-31` (`[E16]`) and RFC Security (`[E22]`) state `"pen-test deferred per Slack"`, which is informal and unverifiable (never `READY`).
  - Remaining checks: `R1-open-p0-p1` `READY`, `R2-missing-owner` `READY`, `R4-cross-version` `BLOCKED` (`PAY-32` `[E17]` in `Payments API v2.5.0`), `R5-stub-runbook` `BLOCKED` (RFC rollback `"TBD"` `[E20]`), `L1-rollback-rehearsal` `BLOCKED`, `L3-operational-readiness` `UNKNOWN` (`[E25]`).

**Formatted Output:**
- **Verdict:** `BLOCKED` (`Payments API v2.4.0`, audit `spike-1796865618251`, `28` items, bundle `a131a498f080…`)
- **Top 3 Blockers:**
  1. `R3-stale-qa` (`BLOCKED`, `[E15]`, Owner: Priya): `PAY-30` shows `Last commit: 2026-11-22` after `QA verified: 2026-11-20`. **Unblock:** Re-run QA on the latest commit and record the updated `QA verified:` date on `PAY-30`.
  2. `R5-stub-runbook` / `L1-rollback-rehearsal` (`BLOCKED`, `[E20]`, Owner: Ravi): RFC `Rollback plan` says `"Rollback: TBD before prod."` **Unblock:** Replace `"TBD"` with a rehearsed rollback script before requesting any sign-off.
  3. `R4-cross-version` (`BLOCKED`, `[E17]`, Owner: Ravi): Linked issue `PAY-32` is `To Do` in `Payments API v2.5.0`. **Unblock:** Finish `PAY-32` in `v2.4.0` or unlink the cross-version blocker.
- **Unverified Waiver (`UNKNOWN` — cannot approve):** `L2-waiver-and-signoff` (`[E16]`, `[E22]`, Owner: Meera): `PAY-31` relies on an informal Slack pen-test deferral. **Action needed:** Either complete the pen-test or have a named security approver record a formal time-boxed waiver (approver + compensating control + future expiry).
- **Console:** `https://sriomkar.atlassian.net/jira/software/projects/PAY` (open **Release Readiness**).

## 6. Failure Modes & Edge-Case Handling

- **Missing waiver or QA evidence:** If Done issues lack `QA verified` / `Last commit` dates or no evidence exists for a claimed exception, report `UNKNOWN` — never assume sign-off.
- **`UNKNOWN` audit or `L2` `UNKNOWN`:** State clearly that an unverified claim blocks a `READY` release under ShipGate's fail-closed rule.
- **Informal Slack/chat waiver:** Always `UNKNOWN`, never approved and never `CONDITIONAL` without a named approver, compensating control, and future expiry.
- **Expired waiver:** Always `BLOCKED` (`R6-expired-waiver`) until renewed with a future expiry or remediated.
- **Rollback literally `"TBD"`:** Never let a waiver on one issue hide a `"TBD"` rollback (`R5-stub-runbook` / `L1-rollback-rehearsal` remain `BLOCKED`).
- **Cached `L2` reason text contradicts `R`-checks:** Trust the current `R`-check verdicts (`R1`–`R6`) and check `verdict` fields over stale cached prose.
