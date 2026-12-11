// ShipGate — In-memory SHIP v0.5-predeploy-core test fixture (SHIP-40).
//
// Why this file exists:
// On Dec 10, 2026, the first fresh-bundle (non-cached) Stage 3 live dogfood
// audit (`spike-1796954013725`, project SHIP, fix version `v0.5-predeploy-core`,
// 19 evidence items) produced UNKNOWN on all three Stage 3 checks (L1-L3) with:
//   "LLM output missing or malformed for this check — failing closed to UNKNOWN.
//    [Forensic Verifier: UNVERIFIED_UNKNOWN]"
//
// Unlike the PAY demo fixture (15 Done issues + explicit rollback/waiver/canary
// seeds), the SHIP bundle has:
//   - 5 Jira issues, all in "To Do" (zero Done issues)
//   - 14 Confluence sections, including placeholder/developer setup pages
//     ("My Local Environment (Fill In Once)" with fenced shell commands,
//     "Sprint 1 Tasks (Check Off As You Finish)" with unchecked items,
//     and ShipGate design/RFC pages)
//
// This fixture reproduces that exact 19-item shape offline at $0 LLM cost.

import { canonical, excerpt, hashItem, sha256Hex, truncate } from '../../src/crawler/evidence.js';

export const SHIP_FIX_VERSION = 'v0.5-predeploy-core';

const OMKAR = {
  accountId: '712020:3e7a2199-d63e-40de-9183-966e02af9931',
  displayName: 'Sri Omkar D',
};

function makeShipIssueRaw({ key, summary, priority = 'Medium', description }) {
  return {
    kind: 'ISSUE',
    sourceAri: `https://sriomkar.atlassian.net/rest/api/3/issue/${key}`,
    summary: truncate(`${key}: ${summary}`),
    rawExcerpt: excerpt(`${key}: ${summary}\n${description}`),
    content: {
      kind: 'ISSUE',
      key,
      summary,
      status: 'To Do',
      description,
      assignee: OMKAR,
      priority,
      labels: ['sprint-2'],
      components: ['shipgate-core'],
      fixVersions: [SHIP_FIX_VERSION],
      updated: '2026-12-10T18:00:00.000Z',
      remoteLinks: [],
    },
  };
}

function makeShipSectionRaw({ pageId, title, heading, text }) {
  return {
    kind: 'PAGE_SECTION',
    sourceAri: `https://sriomkar.atlassian.net/wiki/spaces/SHIP/pages/${pageId}`,
    summary: truncate(`${title} — ${heading}`),
    rawExcerpt: excerpt(`${title} / ${heading}\n${text}`),
    content: {
      kind: 'PAGE_SECTION',
      pageId,
      title,
      heading,
      text,
      viaRemotelink: false,
    },
  };
}

// Assemble the 19-item SHIP v0.5-predeploy-core bundle using the exact same
// deterministic canonical sorting, [E1..E19] numbering, and SHA-256 hashing
// as Stage 1 (`src/crawler/crawlFixVersion.js`).
export function buildShip19Bundle() {
  const rawItems = [
    // --- 5 Jira issues (all To Do, zero Done issues) ---
    makeShipIssueRaw({
      key: 'SHIP-21',
      summary: 'Stage 3 @forge/llm tiered extraction and synthesis',
      priority: 'High',
      description: 'Wire claude-haiku-5-5 extraction and claude-sonnet-5-5 synthesis with bundle_sha256 cache.',
    }),
    makeShipIssueRaw({
      key: 'SHIP-22',
      summary: 'Stage 4 fail-closed forensic verifier',
      priority: 'High',
      description: 'Verify evidence IDs, verbatim quotes, prompt-injection firewall, and mechanical overrides.',
    }),
    makeShipIssueRaw({
      key: 'SHIP-23',
      summary: 'Ablation and regression test suite T01-T14',
      priority: 'Medium',
      description: 'Offline pure test suite covering T01-T14 plus live dev-site verification hooks.',
    }),
    makeShipIssueRaw({
      key: 'SHIP-24',
      summary: 'Expand 3 SKILL.md playbooks for release governance',
      priority: 'Medium',
      description: 'Finalize release-evidence-audit, migration-and-runbook-check, and exception-and-signoff-gate playbooks.',
    }),
    makeShipIssueRaw({
      key: 'SHIP-25',
      summary: 'Dogfood ShipGate audit on SHIP v0.5-predeploy-core',
      priority: 'Medium',
      description: 'Run first dogfooding pre-deploy audit on SHIP v0.5-predeploy-core and capture evidence ledger.',
    }),

    // --- 14 Confluence sections (placeholder setup docs + ShipGate RFCs) ---
    makeShipSectionRaw({
      pageId: '100101',
      title: 'ShipGate — Home',
      heading: 'Overview',
      text: 'ShipGate is an evidence-grounded release readiness reviewer for Jira and Confluence. Devpost draft (TBD).',
    }),
    makeShipSectionRaw({
      pageId: '100101',
      title: 'ShipGate — Home',
      heading: 'Milestones',
      text: 'v0.1-spike Dec 3; v0.5-predeploy-core Dec 10; v0.9-live-governor Dec 17; v1.0-codegeist-ga Dec 22.',
    }),
    makeShipSectionRaw({
      pageId: '100102',
      title: 'My Local Environment (Fill In Once)',
      heading: 'Tooling & Shell',
      text: 'Fill in local paths once:\n```bash\nsource ~/.forge-env\nforge --version # pinned 16.0.0\n```\nNode 22.23.5 on de-lab.',
    }),
    makeShipSectionRaw({
      pageId: '100102',
      title: 'My Local Environment (Fill In Once)',
      heading: 'Deploy Checklist',
      text: 'Run `forge lint` then `forge deploy --non-interactive -e development`. Rollback command: TBD once prod env is provisioned.',
    }),
    makeShipSectionRaw({
      pageId: '100103',
      title: 'Sprint 1 Tasks (Check Off As You Finish)',
      heading: 'Spike Checklist',
      text: '[ ] Verify Rovo agent\n[x] Verify Forge SQL round-trip\n[x] Verify @forge/llm Haiku smoke test\n[ ] Update Devpost URL',
    }),
    makeShipSectionRaw({
      pageId: '100103',
      title: 'Sprint 1 Tasks (Check Off As You Finish)',
      heading: 'Open Follow-ups',
      text: 'Track remaining Sprint 2/3 tasks in Jira SHIP board; no formal exception waivers recorded on this page.',
    }),
    makeShipSectionRaw({
      pageId: '100104',
      title: 'Charter, Goals & Codegeist 2026 Compliance Matrix',
      heading: 'Compliance Rules',
      text: '100% Forge-only (@forge/llm inside Atlassian). Every verdict is cited to stored evidence [E#]; every write-back needs a human click.',
    }),
    makeShipSectionRaw({
      pageId: '100105',
      title: 'Decision Log',
      heading: 'ADR Summary',
      text: '2026-11-26: $10 total LLM budget; Forge CLI pinned 16.0.0; Jira/Confluence space key SHIP.',
    }),
    makeShipSectionRaw({
      pageId: '100106',
      title: 'RFC-001: 5-Stage Fail-Closed Pre-Deploy Pipeline',
      heading: 'Stage 1-3 Architecture',
      text: 'Stage 1 bounded crawler assigns canonical [E1..En] IDs and SHA-256 hashes. Stage 2 runs zero-LLM rules. Stage 3 runs Haiku + Sonnet.',
    }),
    makeShipSectionRaw({
      pageId: '100106',
      title: 'RFC-001: 5-Stage Fail-Closed Pre-Deploy Pipeline',
      heading: 'Stage 4-5 Verification',
      text: 'Stage 4 verifies evidence IDs, verbatim quotes, and mechanical overrides. Stage 5 requires single-use commit_token bound to bundle_sha256.',
    }),
    makeShipSectionRaw({
      pageId: '100107',
      title: 'RFC-002: Forge SQL Schema, Caching & Cost Circuit-Breaker',
      heading: 'Cost Controls',
      text: 'Cache-first on bundle_sha256 ($0 on repeats), hard cap of 2 LLM calls per audit, zero automatic Async retries on billing errors.',
    }),
    makeShipSectionRaw({
      pageId: '100108',
      title: 'Sprint 2 Log (Dec 4 – Dec 10): @forge/llm, Forensic Verifier & Skills',
      heading: 'Sprint 2 Goal',
      text: 'Goal: scoped LLM checks + fail-closed verifier + 3 skill playbooks + first dogfooding audit on SHIP itself.',
    }),
    makeShipSectionRaw({
      pageId: '100109',
      title: 'RFC-004: rovo:agent, rovo:skill & rovo:mcp Contract Spec',
      heading: 'MCP Tools',
      text: 'Read-only MCP tools: get_audit_report, check_release_gate, inspect_evidence_item, validate_remediation_action.',
    }),
    makeShipSectionRaw({
      pageId: '100110',
      title: 'ShipGate Production Runbook & Incident Response',
      heading: 'Operations Placeholder',
      text: 'Monitoring dashboard link: TODO add Forge metrics alert panel before v1.0-codegeist-ga.',
    }),
  ];

  const hashed = rawItems.map((raw) => ({
    ...raw,
    contentSha256: hashItem(raw.content),
  }));

  hashed.sort((a, b) =>
    `${a.kind}:${a.sourceAri}:${a.contentSha256}`.localeCompare(
      `${b.kind}:${b.sourceAri}:${b.contentSha256}`
    )
  );

  const items = hashed.map((raw, idx) => ({
    evidenceId: `E${idx + 1}`,
    kind: raw.kind,
    sourceAri: raw.sourceAri,
    summary: raw.summary,
    rawExcerpt: raw.rawExcerpt,
    contentSha256: raw.contentSha256,
    content: raw.content,
  }));

  const bundleSha256 = sha256Hex(
    canonical(items.map((it) => [it.evidenceId, it.contentSha256]))
  );

  return { items, bundleSha256, fixVersion: SHIP_FIX_VERSION };
}
