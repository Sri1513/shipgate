# ShipGate — Stage-by-Stage Deep Dive: Stage 1 Notes

**Date:** Nov 30, 2026 · **Session:** Omkar + Friday, one stage at a time
**Scope:** Stage 1 — the crawler and the evidence bank. Later stages get their own notes.
**Source of truth:** the merged final plan (`final-plan.md`), the live SHIP-18 code
(`ship18/crawlFixVersion.js`, `ship18/evidence.js`), and the verified Nov 29 crawl run.

---

## 1. The big picture in one paragraph

Confluence holds the **story of a project end to end** — the architecture, the design,
the runbooks, the RFCs, the test plans. Jira holds the **workflow** — the work broken
into issues, each with a state, an owner, a priority. ShipGate builds a **bank** out
of both: the `[E#]` evidence registry. Then it cross-checks: for everything the
release claims, is there proof in the bank, and do Jira and Confluence agree with
each other? The gate judges one thing — a **Fix Version** (like v2.4.0), not a project.
"SHIP" is only the project key of our own tracker; the release itself is the version.

---

## 2. How we get the information from Jira and Confluence

Yes to all three guesses: **JavaScript, API calls, and Atlassian's own library.**

- The code is JavaScript, running inside Atlassian Forge itself — in the async
  consumer (`audit-orchestrator-consumer`) that runs the audit.
- The library is **`@forge/api`**. The calls are:
  - **Jira:** `api.asApp().requestJira(...)` — POST `/rest/api/3/search/jql` with a
    JSON body: the JQL (`project = SHIP AND fixVersion = "v0.1-spike"`), the fields
    wanted (`key, summary, description, comment, issuelinks, status`), and a page
    token. Linked issues (level 2) are fetched one by one with
    GET `/rest/api/3/issue/{key}`.
  - **Confluence:** `api.asApp().requestConfluence(...)` — GET
    `/wiki/rest/api/content/search` with CQL (`type=page AND space=SHIP`) and
    `expand=body.storage`, so each page arrives with its body already attached.
- **Why `asApp()` and not `asUser()`:** the audit runs in a background consumer with
  no user sitting there, so `asUser()` fails with a 401 (`AUTH_TYPE_UNAVAILABLE` —
  proven live Nov 28). The app's own permissions (the scopes in `manifest.yml`)
  govern what it can read.
- **Two endpoints Atlassian killed while we were building:**
  - GET `/rest/api/3/search` is gone (HTTP 410). The POST `/search/jql` version is
    the only way, and it pages with tokens (`nextPageToken` / `isLast`), not page
    numbers.
  - Fetching one Confluence page at a time 401s under `asApp()`, so the body is
    pulled inside the search response instead. (Also: the `query:` option sends
    values unencoded — raw spaces in CQL break the request, so the query string is
    inlined in the route.)
- **Hard caps:** 150 issues max, 25 pages max, links followed only one level deep
  (level 1 = version issues, level 2 = issues linked from level 1).

---

## 3. What format is the information in?

**JSON over the wire** — both APIs answer in JSON. But inside that JSON, the actual
writing comes in two different shapes:

- **Jira descriptions and comments are ADF** — Atlassian Document Format. It is JSON
  too, but structured: a tree of paragraphs, text runs, lists. Not readable as-is.
- **Confluence page bodies are HTML** — the storage format, an HTML string sitting
  inside the JSON.

The crawler normalizes both to **plain text** before anything else happens:
`adfToText()` walks the ADF tree and pulls the words out; `htmlToText()` strips the
HTML tags (after splitting the page into sections by heading). Known cosmetic gap:
raw HTML entities (`&amp;`, `&ndash;`, `&lt;`) still survive in summaries — polish
later.

Then each item gets an `[E#]` label and a **SHA-256 hash** over canonical JSON, and
only a short summary (500 characters max) is stored in Forge SQL. **The full text is
never stored** — the hash is the commitment to the content.

**What the LLM sees:** plain text only, never raw ADF or HTML. The `@forge/llm`
call takes plain-text messages, and the prompt is built as structured text that
demands `evidence_ids[]` plus an exact `verbatim_quote`. Rovo itself never touches
the Jira or Confluence APIs — it calls our shared Forge actions, which read the
stored evidence.

---

## 4. How Confluence pages and Jira issues are segregated (no false matching)

There is **no fuzzy matching anywhere**. No title matching, no similarity scoring,
no "this page probably belongs to that issue." A wrong pairing cannot happen because
pairings are never guessed.

- Every item in the registry is separate, with its own identity: `kind`
  (`ISSUE` / `COMMENT` / `PAGE` / `PAGE_SECTION`), its own `sourceAri` (the exact
  Atlassian address of the thing it came from), and its own SHA-256 hash.
- The **only** connection the crawler ever follows is one Jira already knows about:
  `issuelinks` — an explicit link on an issue pointing at another issue. That is how
  level 2 works.
- Confluence pages are gathered **by space** (everything in the SHIP space, cap 25),
  not by matching them to issues. A page and an issue sit side by side in the same
  bundle as independent items.

---

## 5. How the pre-deployment checks are judged

Stage 2, the rule engine, is **designed in the plan and is the next build task
(SHIP-19)** — it is not running code yet. Its checks need no pairings either,
because they are built two ways:

- **Per-item checks.** Does *this* issue have an owner? Is *this* P0 still
  unresolved? Does *this* runbook section say "TBD"? Each check looks at one item's
  own fields and text.
- **Bundle-wide absence checks.** Is there *any* rollback evidence for this migration
  anywhere in the bundle? Absence of evidence is the blocker.

**Verdict rule (fail-closed):** any verified BLOCKED check makes the whole verdict
BLOCKED. If nothing blocks but something cannot be verified, the verdict is
UNKNOWN — never READY. READY means every check passed with cited evidence behind it.

**Safety net (Stage 4, the forensic verifier):** every LLM claim must carry
`evidence_ids[]` plus a `verbatim_quote`, and the verifier checks that quote
word-for-word against the stored text of the cited item. Even if the LLM hallucinated
a pairing, the quote would not exist in that item, the claim becomes UNKNOWN, and a
wrong pairing can only ever produce UNKNOWN — never a false READY.

**Honest gap:** Confluence pages do not carry a Fix Version the way Jira issues do,
so the crawler takes every page in the space — including pages from older releases.
That is over-inclusion, not false pairing: an extra page can add evidence or block
on a "TBD", but it can never invent a pass, because a pass needs cited evidence and
every claim gets quote-checked. The real fix, when the Console is built, is letting
the owner scope the space — and the Teamwork Graph query can already pull only pages
linked to the version's issues.

---

## 6. The demo cases (Payments API v2.4.0)

- **PAY-418 — BLOCKED, stale QA.** Confluence says QA verified on the 20th; Jira
  shows a commit on the 22nd, after that. The QA evidence is stale.
- **PAY-412 — BLOCKED, missing DB rollback.** Jira says the migration is done, but
  the Teamwork Graph found an *unlinked* RFC whose rollback section says
  "TBD before prod". Nothing anywhere in the bundle contradicts it.
- **PAY-420 — UNKNOWN, unverified security waiver.** A doc mentions a waiver, but
  there is no ticket or record proving it.

**TBD** = "To Be Decided." The rollback section literally says "TBD before prod" —
nobody has written the rollback plan yet. That is exactly why PAY-412 is blocked:
you cannot ship a database migration with no way back.

**PAY** = a Jira issue key, the project prefix. Our real tracker uses SHIP
(SHIP-18 is the crawler task). The demo data pretends to be a project called
"Payments API", so its issues are PAY-412, PAY-418, PAY-420. The number is just the
issue number inside that project.

---

## 7. How real teams work (and where ShipGate sits in it)

Confluence first, usually: the architecture and design docs get written while the
project is being shaped. Then the Jira issues are carved out of those docs — epic,
stories, tasks — and they link back to the pages they came from. Both directions
exist: an issue links to its design page, and the Confluence page embeds the Jira
issues for that stage. Then the team works it **sprint by sprint, issue by issue**,
and a Fix Version collects what a set of sprints delivered.

ShipGate does not organize that work — **it audits the result**. The team does the
docs-and-issues work all through the sprints, and at release time ShipGate gathers
everything for one Fix Version and asks, "is this actually ready to ship?"

Live example: our own ShipGate tracker. The 4 Confluence pages (Project Hub,
System Architecture, Sprint 1 Tracker, QA & Stress-Test Checklist) and the 38 Jira
issues were written in parallel, and the SHIP-18 crawler read exactly those —
13 issues and 14 page sections, 28 evidence items, verified Nov 29, 2026.

---

## Glossary

- **Audit trail** — the record of what happened; here, the hashed `[E#]` evidence
  bank behind a verdict.
- **ADF** — Atlassian Document Format, the JSON tree Jira stores rich text in.
- **[E#]** — evidence label (E1, E2, …) given to each item in crawl order.
- **Fix Version** — the release being judged (e.g. v2.4.0); a set of issues tagged
  for one release.
- **asApp() / asUser()** — Forge API identities. `asApp()` acts as the app itself
  (used in background consumers); `asUser()` acts as the signed-in user.
- **Bundle hash** — one SHA-256 over all the items' hashes; it commits to the exact
  evidence set a verdict was built on.
- **TBD** — To Be Decided.
- **PAY** — Jira project key of the demo "Payments API" project.

---

## Corrections found Nov 30 (Gemini review, verified against the code)

Gemini reviewed these notes and found 4 gaps. Checked claim by claim against
`ship18/crawlFixVersion.js`, `ship18/evidence.js`, and `ship17/dal.js`:

1. **500-char truncation vs. Stage 4 quote check — REAL.** `addEvidenceItem` stores
   only `audit_id, evidence_id, kind, source_ari, summary, sha256` — the summary is
   capped at 500 chars (`VARCHAR(512)`) and the full content object is hashed and
   dropped. The design says the verifier re-reads the live source by `source_ari`,
   which works but is fragile (drift = live text differs from the hashed snapshot),
   and the Forensic Trace drawer + `inspect_evidence_item` can only ever show the
   500-char summary. Fix: store the normalized chunk text in a new `raw_excerpt`
   TEXT column (e.g. up to ~6,000 chars). The 90-day prune is Gemini's suggestion,
   not in our plan.
2. **Missing Jira fields for Stage 2 — REAL.** Both Jira calls request only
   `key, summary, description, comment, issuelinks, status`. Missing: `assignee`
   (owner check), `priority` (P0/P1 check), `fixVersions` (cross-version deps),
   `labels` / `components` (Loop 3 rules), `updated`. PAY-418's `qa_verified_at` /
   `last_commit_at` are not standard Jira fields at all — the seeder needs a
   convention for them (custom field, or encoded in description/comment).
3. **`asApp()` privilege — concern REAL, label INVENTED.** `final-plan.md` mentions
   only one P0 invariant (#1, no external LLM keys). There is no "P0 Invariant #3
   (Zero Privilege Escalation)" in our plan. The Partial Visibility Notice *is* in
   the plan. On the dev site (one user, the admin) `asApp()` changes nothing today;
   the decision matters before stress test T15 / Marketplace review. Gemini's two
   remedies (`allowImpersonation`, `authorize()`) match known Forge features but were
   not verified against Atlassian's docs in this check.
4. **HTML entities + Confluence scoping — REAL.** `htmlToText()` decodes only
   `&nbsp;`; `&amp;` / `&ndash;` / `&lt;` survive, and an LLM quoting `&` where the
   stored text has `&amp;` will fail Stage 4's exact-substring check. Fix: decode
   entities in `htmlToText()`. Jira `remotelink`
   (`GET /rest/api/3/issue/{key}/remotelink`) returns the exact Confluence pages
   explicitly linked to a ticket — real endpoint, worth adding alongside the
   Teamwork Graph query and the space fallback (cost: one extra call per issue).

Two errors in Gemini's own sequence: "pure TypeScript rules" is wrong — the repo is
JavaScript by the Nov 28 decision, TypeScript is a later call. "Publish
sriomkar.com/shipgate" is not in our plan. Its "22 days left" (Nov 30 → Dec 22) is
correct.

**Status:** patches not started — Omkar asked for a check, not the build. Proposed
order when he says go: patch #1, #2, #4 as a small SHIP-18 follow-up commit, lock
the #3 answer (keep `asApp()` now; read-time `authorize()` gate before T15), then
start SHIP-19.

---

## Related files

- `final-plan.md` — the merged canonical plan (5 stages, Loops 2–3, demo storyboard).
- `ship18/crawlFixVersion.js`, `ship18/evidence.js` — the Stage 1 code discussed here.
- `shipgate-eraser-diagram.md` — full 12-group Eraser diagram (with demo + guards).
- `shipgate-architecture-eraser-diagram.md` — architecture only, 8 groups.
- `shipgate-architecture-simple-eraser-diagram.md` — simplified, 5 groups.
- `shipgate-architecture-simplest-eraser-diagram.md` — simplest, one chain.
