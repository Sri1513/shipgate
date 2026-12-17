// ShipGate — audit-on-miss for MCP/Rovo gate checks.
//
// Why: Forge SQL is partitioned per installation/context. Audits run
// from the Jira Console land in that installation's database; an MCP
// client (Gemini/Claude/Cursor via rovo:mcp) executes in a different
// context whose Forge SQL database starts empty — verified live
// 2026-12-16: list_release_audits scanned 0 and check_release_gate
// returned UNKNOWN "No audit found" on a site with many Console PAY
// audits, right after ensureSchema created fresh empty tables there.
// There is no handler-side cloudId/installation scoping to fix: the
// DAL queries are plain, the partition is the platform's.
//
// Smallest reliable fix: when check_release_gate finds no stored
// audit in its own partition, run a bounded inline audit (Stage 1
// crawl + Stage 2 deterministic rules, no LLM calls — action timeout
// safe), persist audit + evidence + gate results into this partition
// (so list/get/inspect populate afterwards), and return the verdict.
//
// Fail-closed: rules alone can prove BLOCKED, never READY. If no rule
// blocks, verdict is UNKNOWN because Stage 3/4 LLM checks did not run
// inline. A full Console/Rovo audit remains the READY path.

export function inlineVerdict(ruleResults) {
  const results = ruleResults || [];
  if (results.some((r) => r.verdict === 'BLOCKED')) return 'BLOCKED';
  return 'UNKNOWN';
}

// deps: { crawlFixVersion, runRules, createAudit, updateAudit,
//         clearEvidence, addEvidenceItem, clearGateResults,
//         addGateResult, saveAuditVisibility?, now? }
export async function runInlineAudit({ fixVersion, projectKey }, deps) {
  const now = deps.now || Date.now;
  const auditId = `mcp-${now()}`;
  await deps.createAudit({ auditId, fixVersion, projectKey });
  try {
    await deps.updateAudit(auditId, { status: 'RUNNING' });
    const result = await deps.crawlFixVersion({ fixVersion, projectKey });
    await deps.clearEvidence(auditId);
    for (const item of result.items || []) {
      await deps.addEvidenceItem({ auditId, ...item });
    }
    if (deps.saveAuditVisibility) {
      await deps.saveAuditVisibility(auditId, {
        truncated: result.truncated,
        skippedItems: result.skippedItems || [],
      });
    }
    const { results: ruleResults } = deps.runRules(result.items || [], { fixVersion, waivers: [] });
    const results = [...ruleResults];
    if (deps.partialVisibilityCheck) {
      const partial = deps.partialVisibilityCheck(result);
      if (partial) results.push(partial);
    }
    const verdict = inlineVerdict(results);
    await deps.clearGateResults(auditId);
    for (const r of results) {
      await deps.addGateResult({ auditId, ...r });
    }
    await deps.updateAudit(auditId, {
      status: 'COMPLETE',
      bundle_sha256: result.bundleSha256,
      verdict,
    });
    return {
      audit_id: auditId,
      fix_version: fixVersion,
      project_key: projectKey,
      status: 'COMPLETE',
      verdict,
      bundle_sha256: result.bundleSha256,
      evidence_count: (result.items || []).length,
      checks: results,
      inline: true,
      llm_checks_run: false,
    };
  } catch (error) {
    try {
      await deps.updateAudit(auditId, { status: 'FAILED' });
    } catch {
      // best-effort; original error is what the caller reports
    }
    throw error;
  }
}
