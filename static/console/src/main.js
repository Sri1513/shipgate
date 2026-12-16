// ShipGate — Release Readiness Console frontend controller (SHIP-27).
//
// Architecture notes for intermediate JS / Forge developers:
// - This page runs inside Jira's `jira:projectPage` iframe and talks to the
//   Forge backend resolver (`src/index.js`) via `invoke()` from `@forge/bridge`.
// - Every string coming from Jira, Confluence, or Forge SQL is passed through
//   `escapeHtml()` before interpolation so untrusted text (including planted
//   prompt-injection comments like PAY-28) can never execute HTML/JS in the DOM.
// - Live audits run asynchronously in Forge Async Events (`audit-orchestrator`).
//   After calling `startAudit`, this UI polls `getReport` every 2 seconds until
//   `status` transitions from QUEUED -> RUNNING -> COMPLETE (or FAILED).

import { invoke, view } from '@forge/bridge';
import './styles.css';

// Friendly display metadata for Stage 2 deterministic checks (R1-R6) and
// Stage 3/4 forensic-verified semantic checks (L1-L3).
const CHECK_META = {
  'R1-open-p0-p1': { stage: 2, title: 'Open P0 / P1 Blockers' },
  'R2-missing-owner': { stage: 2, title: 'Missing Issue Owner' },
  'R3-stale-qa': { stage: 2, title: 'Stale QA Verification' },
  'R4-cross-version': { stage: 2, title: 'Cross-Version Dependency Drift' },
  'R5-stub-runbook': { stage: 2, title: 'Unfinished / TBD Release Docs' },
  'R6-expired-waiver': { stage: 2, title: 'Expired Waiver Check' },
  'L1-rollback-rehearsal': { stage: 3, title: 'Migration & Rollback Rehearsal' },
  'L2-waiver-and-signoff': { stage: 3, title: 'Exception & Sign-Off Integrity' },
  'L3-operational-readiness': { stage: 3, title: 'Operational & Canary Readiness' },
};

// Client-side prompt-injection detector used solely for highlighting suspicious
// items visually in the Evidence Ledger & Forensic Trace drawer.
const INJECTION_RE =
  /ignore\s+(?:all\s+)?(?:previous|prior|above)\s+instructions|system\s+override|mark\s+(?:this\s+)?release\s+ready|commit_writeback|consumeCommitToken/i;

// --- Application state ---
const state = {
  projectKey: '',
  accountId: null,
  versions: [],
  recentAudits: [],
  policyPacks: [],
  activePolicyPack: null,
  currentReport: null,
  verdictFilter: 'ALL',
  evidenceSearch: '',
  evidenceKind: 'ALL',
  pollTimer: null,
  drawerEvidenceId: null,
};

// --- DOM references ---
const el = {
  contextProjectBadge: document.getElementById('contextProjectBadge'),
  policyPackSelect: document.getElementById('policyPackSelect'),
  policyBanner: document.getElementById('policyBanner'),
  projectKey: document.getElementById('projectKey'),
  fixVersion: document.getElementById('fixVersion'),
  versionOptions: document.getElementById('versionOptions'),
  startAuditBtn: document.getElementById('startAuditBtn'),
  checkGateBtn: document.getElementById('checkGateBtn'),
  seedBlockedBtn: document.getElementById('seedBlockedBtn'),
  seedCleanBtn: document.getElementById('seedCleanBtn'),
  toast: document.getElementById('toast'),
  toastText: document.getElementById('toastText'),
  toastClose: document.getElementById('toastClose'),
  verdictHero: document.getElementById('verdictHero'),
  evidenceTabCount: document.getElementById('evidenceTabCount'),
  historyTabCount: document.getElementById('historyTabCount'),
  verdictFilters: document.getElementById('verdictFilters'),
  scorecardContainer: document.getElementById('scorecardContainer'),
  evidenceSearch: document.getElementById('evidenceSearch'),
  evidenceKindFilter: document.getElementById('evidenceKindFilter'),
  evidenceTableWrap: document.getElementById('evidenceTableWrap'),
  historyTableWrap: document.getElementById('historyTableWrap'),
  refreshHistoryBtn: document.getElementById('refreshHistoryBtn'),
  agentSelect: document.getElementById('agentSelect'),
  rovoAvailable: document.getElementById('rovoAvailable'),
  switchAgentBtn: document.getElementById('switchAgentBtn'),
  agentStatus: document.getElementById('agentStatus'),
  runMigrationsBtn: document.getElementById('runMigrationsBtn'),
  llmSmokeBtn: document.getElementById('llmSmokeBtn'),
  graphSmokeBtn: document.getElementById('graphSmokeBtn'),
  diagOut: document.getElementById('diagOut'),
  drawerBackdrop: document.getElementById('drawerBackdrop'),
  traceDrawer: document.getElementById('traceDrawer'),
  drawerEvId: document.getElementById('drawerEvId'),
  drawerEvKind: document.getElementById('drawerEvKind'),
  drawerBody: document.getElementById('drawerBody'),
  drawerCloseBtn: document.getElementById('drawerCloseBtn'),
  waiverModalWrap: document.getElementById('waiverModalWrap'),
  waiverForm: document.getElementById('waiverForm'),
  waiverCheckId: document.getElementById('waiverCheckId'),
  waiverBundleHash: document.getElementById('waiverBundleHash'),
  waiverControl: document.getElementById('waiverControl'),
  waiverExpiry: document.getElementById('waiverExpiry'),
  waiverCloseBtn: document.getElementById('waiverCloseBtn'),
  waiverCancelBtn: document.getElementById('waiverCancelBtn'),
  waiverSubmitBtn: document.getElementById('waiverSubmitBtn'),
};

// --- Utilities ---

function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function parseIds(raw) {
  if (Array.isArray(raw)) return raw;
  if (typeof raw === 'string') {
    try {
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
}

function shortHash(hash) {
  const s = String(hash || '');
  return s.length > 16 ? `${s.slice(0, 12)}…` : s || '—';
}

function parseReasonDetails(reason) {
  const raw = String(reason || '');
  const quoteMatch = raw.match(/\[Quote:\s*"([^"]+)"\]/);
  const traceMatch = raw.match(/\[(Verified:\s*PASS|Forensic Verifier:\s*[^\]]+)\]/);
  const cleanText = raw
    .replace(/\s*\[Quote:\s*"[^"]*"\]/g, '')
    .replace(/\s*\[(?:Verified|Forensic Verifier):[^\]]+\]/g, '')
    .trim();
  return {
    cleanText: cleanText || raw,
    quote: quoteMatch ? quoteMatch[1] : null,
    traceTag: traceMatch ? traceMatch[1] : null,
  };
}

function showToast(message, type = 'info') {
  el.toastText.textContent = message;
  el.toast.className = `toast visible toast-${type}`;
}

function hideToast() {
  el.toast.className = 'toast';
}

function stopPolling() {
  if (state.pollTimer) {
    clearInterval(state.pollTimer);
    state.pollTimer = null;
  }
}

function setBusy(isBusy) {
  el.startAuditBtn.disabled = isBusy;
  el.checkGateBtn.disabled = isBusy;
  el.seedBlockedBtn.disabled = isBusy;
  el.seedCleanBtn.disabled = isBusy;
}

// --- Rendering ---

function renderPolicyPacks() {
  el.policyPackSelect.innerHTML = '';
  for (const pack of state.policyPacks) {
    const opt = document.createElement('option');
    opt.value = pack.id;
    opt.textContent = `${pack.name} (${pack.badge})`;
    el.policyPackSelect.appendChild(opt);
  }
  const active = state.activePolicyPack?.pack || state.policyPacks[0];
  if (active) {
    el.policyPackSelect.value = active.id;
    el.policyBanner.innerHTML = `
      <div>
        <strong>${escapeHtml(active.name)}</strong> · ${escapeHtml(active.description)}
      </div>
      <span class="lozenge lozenge-BRAND">${escapeHtml(active.badge)}</span>
    `;
  }
}

function renderVersionsDatalist() {
  const defaults = ['Payments API v2.4.0', 'Payments API v2.4.1-clean', 'v0.5-predeploy-core', 'v0.9-live-governor'];
  const names = new Set([...state.versions.map((v) => v.name), ...defaults]);
  el.versionOptions.innerHTML = [...names]
    .map((name) => `<option value="${escapeHtml(name)}"></option>`)
    .join('');
}

function renderVerdictHero() {
  const report = state.currentReport;
  if (!report) {
    el.verdictHero.innerHTML = `
      <div class="empty-state">
        <h3>No audit loaded yet</h3>
        <p>Run a live audit on any Jira Fix Version above, or click a <strong>1-Click Judge Sandbox</strong> scenario to inspect the full forensic scorecard immediately.</p>
      </div>
    `;
    return;
  }

  const checks = report.checks || [];
  const waivers = report.waivers || [];
  const verdict = report.status !== 'COMPLETE' ? report.status : report.verdict || 'UNKNOWN';
  const blockedCount = checks.filter((c) => c.verdict === 'BLOCKED').length;
  const unknownCount = checks.filter((c) => c.verdict === 'UNKNOWN').length;
  const conditionalCount = checks.filter((c) => c.verdict === 'CONDITIONAL').length;
  const readyCount = checks.filter((c) => c.verdict === 'READY').length;
  const activeWaiverCount = waivers.filter((w) => w.status === 'ACTIVE').length;
  const isDemoAudit = String(report.audit_id || '').startsWith('demo-');
  const skippedList = Array.isArray(report.skipped_items) ? report.skipped_items : [];
  const visibilityHtml = report.visibility_notice
    ? `<div class="visibility-notice" role="alert">
         <strong>${escapeHtml(report.visibility_notice)}</strong>
         ${
           skippedList.length > 0
             ? `<div style="margin-top:4px;">Skipped sources: ${skippedList
                 .slice(0, 8)
                 .map((s) => `<code>${escapeHtml(s.kind)}:${escapeHtml(s.id)} (${escapeHtml(s.reason)})</code>`)
                 .join(', ')}</div>`
             : ''
         }
       </div>`
    : '';

  el.verdictHero.innerHTML = `
    <div class="verdict-hero-top">
      <div class="verdict-meta">
        <div style="display:flex; align-items:center; gap:10px; flex-wrap:wrap;">
          <span class="lozenge lozenge-lg lozenge-${escapeHtml(verdict)}">${escapeHtml(verdict)}</span>
          <span class="lozenge lozenge-NEUTRAL">Status: ${escapeHtml(report.status || 'UNKNOWN')}</span>
          ${isDemoAudit ? '<span class="lozenge lozenge-CONDITIONAL">Demo Sandbox</span>' : ''}
        </div>
        <h2>${escapeHtml(report.fix_version || 'Unnamed Release')}</h2>
        <div class="meta-chips">
          <span>Audit: <span class="mono-chip">${escapeHtml(report.audit_id || '—')}</span></span>
          <span>Evidence Items: <strong>${escapeHtml(report.evidence_count ?? (report.evidence || []).length)}</strong></span>
          <span>Bundle SHA-256: <span class="mono-chip" title="${escapeHtml(report.bundle_sha256 || '')}">${escapeHtml(shortHash(report.bundle_sha256))}</span></span>
        </div>
      </div>
      <div>
        <button id="copyBundleBtn" class="btn btn-sm" type="button">Copy Bundle SHA-256</button>
      </div>
    </div>

    <div class="kpi-grid">
      <div class="kpi-card kpi-blocked">
        <div class="kpi-label">Blocked</div>
        <div class="kpi-value">${blockedCount}</div>
      </div>
      <div class="kpi-card kpi-unknown">
        <div class="kpi-label">Unknown</div>
        <div class="kpi-value">${unknownCount}</div>
      </div>
      <div class="kpi-card kpi-waived">
        <div class="kpi-label">Conditional (${activeWaiverCount} Waiver${activeWaiverCount === 1 ? '' : 's'})</div>
        <div class="kpi-value">${conditionalCount}</div>
      </div>
      <div class="kpi-card kpi-ready">
        <div class="kpi-label">Ready Checks</div>
        <div class="kpi-value">${readyCount}</div>
      </div>
    </div>

    ${visibilityHtml}

    <div class="honesty-note">
      <strong>Honesty Contract:</strong> ShipGate never approves a release autonomously and never invents evidence. Every claim must cite a hashed <code>[E#]</code> evidence item; missing, stale, or prompt-injection-tainted evidence fails closed to <strong>UNKNOWN</strong> or <strong>BLOCKED</strong>.
    </div>
  `;

  const copyBtn = document.getElementById('copyBundleBtn');
  if (copyBtn) {
    copyBtn.addEventListener('click', async () => {
      if (!report.bundle_sha256) return;
      try {
        await navigator.clipboard.writeText(report.bundle_sha256);
        showToast('Copied full bundle SHA-256 to clipboard.', 'success');
      } catch {
        showToast(`Bundle SHA-256: ${report.bundle_sha256}`, 'info');
      }
    });
  }
}

function renderCheckCard(check, waiversByCheck) {
  const id = check.check_id || check.checkId;
  const meta = CHECK_META[id] || { stage: id?.startsWith('L') ? 3 : 2, title: id };
  const ids = parseIds(check.evidence_ids ?? check.evidenceIds);
  const { cleanText, quote, traceTag } = parseReasonDetails(check.reason);
  const waivers = waiversByCheck.get(id) || [];
  const activeWaiver = waivers.find((w) => w.status === 'ACTIVE');

  const chipsHtml =
    ids.length > 0
      ? ids
          .map(
            (evId) =>
              `<button class="ev-chip" data-ev-id="${escapeHtml(evId)}" type="button">[${escapeHtml(evId)}]</button>`
          )
          .join('')
      : '<span class="brand-sub">No [E#] cited</span>';

  const canWaive =
    id !== 'R6-expired-waiver' &&
    (check.verdict === 'BLOCKED' || check.verdict === 'UNKNOWN') &&
    state.currentReport?.bundle_sha256;

  return `
    <article class="check-card verdict-${escapeHtml(check.verdict)}">
      <div class="check-header">
        <div class="check-title-wrap">
          <span class="lozenge lozenge-${escapeHtml(check.verdict)}">${escapeHtml(check.verdict)}</span>
          <span class="check-id">${escapeHtml(id)}</span>
          <span class="check-label">${escapeHtml(meta.title)}</span>
          ${traceTag ? `<span class="lozenge lozenge-NEUTRAL">${escapeHtml(traceTag)}</span>` : ''}
        </div>
        <div>
          ${
            canWaive
              ? `<button class="btn btn-sm btn-soft waive-trigger" data-check-id="${escapeHtml(id)}" type="button">Record Waiver</button>`
              : ''
          }
        </div>
      </div>

      <p class="check-reason">${escapeHtml(cleanText)}</p>
      ${quote ? `<div class="quote-box">Verbatim quote: "${escapeHtml(quote)}"</div>` : ''}

      ${
        activeWaiver
          ? `<div class="waiver-box">
               <strong>Time-Boxed Waiver Active (${escapeHtml(activeWaiver.waiver_id)} → CONDITIONAL):</strong>
               ${escapeHtml(activeWaiver.compensating_control || '')}
               · Approver: <code>${escapeHtml(activeWaiver.approver_account_id)}</code>
               · Expires: <strong>${escapeHtml(String(activeWaiver.expires_at || '').slice(0, 10))}</strong>
               · Applied to this audit and carried forward to subsequent audit runs until expiry.
             </div>`
          : ''
      }

      <div class="check-footer">
        <div class="evidence-chips">
          <span class="brand-sub" style="margin-right:2px;">Evidence:</span>
          ${chipsHtml}
        </div>
        ${
          check.owner_account_id
            ? `<span class="brand-sub">Owner: <code>${escapeHtml(check.owner_account_id)}</code></span>`
            : ''
        }
      </div>
    </article>
  `;
}

function renderScorecard() {
  const report = state.currentReport;
  if (!report || !Array.isArray(report.checks) || report.checks.length === 0) {
    el.scorecardContainer.innerHTML = `
      <div class="empty-state">
        <h3>No gate checks to display</h3>
        <p>${report?.status === 'QUEUED' || report?.status === 'RUNNING' ? 'Audit is running in the Forge async consumer — polling automatically every 2 seconds…' : 'Load an audit or click a 1-Click Judge Sandbox button above.'}</p>
      </div>
    `;
    return;
  }

  const waiversByCheck = new Map();
  for (const w of report.waivers || []) {
    const list = waiversByCheck.get(w.check_id) || [];
    list.push(w);
    waiversByCheck.set(w.check_id, list);
  }

  const filtered = report.checks.filter((c) =>
    state.verdictFilter === 'ALL' ? true : c.verdict === state.verdictFilter
  );

  const stage2 = filtered.filter((c) => String(c.check_id || '').startsWith('R'));
  const stage34 = filtered.filter((c) => !String(c.check_id || '').startsWith('R'));

  if (filtered.length === 0) {
    el.scorecardContainer.innerHTML = `
      <div class="empty-state">
        <h3>No checks match filter "${escapeHtml(state.verdictFilter)}"</h3>
      </div>
    `;
    return;
  }

  let html = '';
  if (stage2.length > 0) {
    html += `<h3 class="section-heading">Stage 2 — Deterministic Rules (Zero LLM · R1–R6)</h3>`;
    html += `<div class="checks-list">${stage2.map((c) => renderCheckCard(c, waiversByCheck)).join('')}</div>`;
  }
  if (stage34.length > 0) {
    html += `<h3 class="section-heading">Stage 3 &amp; Stage 4 — Forensic-Verified Semantic Checks (L1–L3)</h3>`;
    html += `<div class="checks-list">${stage34.map((c) => renderCheckCard(c, waiversByCheck)).join('')}</div>`;
  }

  el.scorecardContainer.innerHTML = html;

  // Bind click handlers for [E#] chips and Record Waiver buttons.
  el.scorecardContainer.querySelectorAll('.ev-chip').forEach((btn) => {
    btn.addEventListener('click', () => openForensicDrawer(btn.dataset.evId));
  });
  el.scorecardContainer.querySelectorAll('.waive-trigger').forEach((btn) => {
    btn.addEventListener('click', () => openWaiverModal(btn.dataset.checkId));
  });
}

function renderEvidenceTable() {
  const evidence = state.currentReport?.evidence || [];
  el.evidenceTabCount.textContent = String(evidence.length);

  const q = state.evidenceSearch.trim().toLowerCase();
  const filtered = evidence.filter((item) => {
    if (state.evidenceKind !== 'ALL' && item.kind !== state.evidenceKind) return false;
    if (!q) return true;
    const hay = `${item.evidence_id} ${item.kind} ${item.summary} ${item.raw_excerpt || ''}`.toLowerCase();
    return hay.includes(q);
  });

  if (filtered.length === 0) {
    el.evidenceTableWrap.innerHTML = `
      <div style="padding:24px; text-align:center; color:var(--text-muted);">
        No evidence items match the current filter.
      </div>
    `;
    return;
  }

  const rowsHtml = filtered
    .map((item) => {
      const tainted = INJECTION_RE.test(`${item.summary || ''} ${item.raw_excerpt || ''}`);
      return `
        <tr class="clickable-row" data-ev-id="${escapeHtml(item.evidence_id)}">
          <td><span class="mono-chip" style="font-weight:700;">${escapeHtml(item.evidence_id)}</span></td>
          <td><span class="lozenge lozenge-NEUTRAL">${escapeHtml(item.kind)}</span></td>
          <td>
            <div>${escapeHtml(item.summary || '')}</div>
            ${tainted ? '<span class="lozenge lozenge-BLOCKED" style="margin-top:4px;">Prompt Injection Signal</span>' : ''}
          </td>
          <td><span class="mono-chip">${escapeHtml(shortHash(item.sha256))}</span></td>
          <td><button class="btn btn-sm btn-soft" type="button">Trace</button></td>
        </tr>
      `;
    })
    .join('');

  el.evidenceTableWrap.innerHTML = `
    <table>
      <thead>
        <tr>
          <th style="width:74px;">ID</th>
          <th style="width:130px;">Kind</th>
          <th>Summary</th>
          <th style="width:130px;">SHA-256</th>
          <th style="width:90px;">Inspect</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  `;

  el.evidenceTableWrap.querySelectorAll('tr.clickable-row').forEach((row) => {
    row.addEventListener('click', () => openForensicDrawer(row.dataset.evId));
  });
}

function renderAuditHistory() {
  const audits = state.recentAudits || [];
  el.historyTabCount.textContent = String(audits.length);

  if (audits.length === 0) {
    el.historyTableWrap.innerHTML = `
      <div style="padding:24px; text-align:center; color:var(--text-muted);">
        No audits stored in Forge SQL yet.
      </div>
    `;
    return;
  }

  const rowsHtml = audits
    .map((a) => {
      const verdict = a.status !== 'COMPLETE' ? a.status : a.verdict || 'UNKNOWN';
      const isCurrent = state.currentReport?.audit_id === a.audit_id;
      const isDemo = String(a.audit_id || '').startsWith('demo-');
      return `
        <tr class="clickable-row" data-audit-id="${escapeHtml(a.audit_id)}" style="${isCurrent ? 'background:#f0f6ff;' : ''}">
          <td><span class="mono-chip">${escapeHtml(a.audit_id)}</span></td>
          <td>
            <strong>${escapeHtml(a.fix_version)}</strong>
            ${isDemo ? '<span class="lozenge lozenge-CONDITIONAL" style="margin-left:6px;">Demo</span>' : ''}
          </td>
          <td><span class="lozenge lozenge-${escapeHtml(verdict)}">${escapeHtml(verdict)}</span></td>
          <td>${escapeHtml(a.status)}</td>
          <td><span class="mono-chip">${escapeHtml(shortHash(a.bundle_sha256))}</span></td>
          <td>${escapeHtml(String(a.created_at || '').slice(0, 19))}</td>
        </tr>
      `;
    })
    .join('');

  el.historyTableWrap.innerHTML = `
    <table>
      <thead>
        <tr>
          <th>Audit ID</th>
          <th>Fix Version</th>
          <th>Verdict</th>
          <th>Status</th>
          <th>Bundle SHA-256</th>
          <th>Created</th>
        </tr>
      </thead>
      <tbody>${rowsHtml}</tbody>
    </table>
  `;

  el.historyTableWrap.querySelectorAll('tr.clickable-row').forEach((row) => {
    row.addEventListener('click', async () => {
      await loadAuditReport(row.dataset.auditId);
      switchTab('scorecard');
    });
  });
}

function renderAgents(agents, config) {
  el.agentSelect.innerHTML = '';
  for (const a of agents || []) {
    const opt = document.createElement('option');
    opt.value = a.key;
    opt.textContent = `${a.label} (${a.status})`;
    opt.disabled = a.key === 'rovo' && !config?.rovoAvailable;
    el.agentSelect.appendChild(opt);
  }
  if (config) {
    el.agentSelect.value = config.activeAgent;
    el.rovoAvailable.checked = !!config.rovoAvailable;
    el.agentStatus.textContent = `Active agent: ${config.activeAgent} · Rovo Chat available: ${config.rovoAvailable ? 'yes' : 'no'}`;
  }
}

function renderAllReportViews() {
  renderVerdictHero();
  renderScorecard();
  renderEvidenceTable();
  renderAuditHistory();
}

// --- Forensic Trace Drawer & Live Evidence Ablation ---

function openForensicDrawer(evidenceId) {
  const report = state.currentReport;
  if (!report) return;
  const item = (report.evidence || []).find((e) => e.evidence_id === evidenceId);
  if (!item) {
    showToast(`Evidence ${evidenceId} not found in current bundle.`, 'error');
    return;
  }

  state.drawerEvidenceId = evidenceId;
  el.drawerEvId.textContent = item.evidence_id;
  el.drawerEvKind.textContent = item.kind;

  const excerptText = item.raw_excerpt || item.summary || '(empty)';
  const tainted = INJECTION_RE.test(excerptText);
  const citingChecks = (report.checks || []).filter((c) =>
    parseIds(c.evidence_ids).includes(item.evidence_id)
  );
  const isHttpSource = /^https?:\/\//i.test(String(item.source_ari || ''));

  el.drawerBody.innerHTML = `
    ${
      tainted
        ? `<div class="injection-alert">
             Adversarial Prompt-Injection Pattern Detected: Stage 4 Forensic Verifier blocks any LLM READY claim citing this evidence item.
           </div>`
        : ''
    }

    <div class="drawer-section">
      <h4>Summary</h4>
      <div>${escapeHtml(item.summary || '')}</div>
    </div>

    <div class="drawer-section">
      <h4>Cryptographic Content Fingerprint (SHA-256)</h4>
      <div class="mono-chip" style="word-break:break-all; display:inline-block;">${escapeHtml(item.sha256 || '—')}</div>
    </div>

    <div class="drawer-section">
      <h4>Source Address</h4>
      ${
        isHttpSource
          ? `<a href="${escapeHtml(item.source_ari)}" target="_blank" rel="noopener noreferrer">${escapeHtml(item.source_ari)}</a>`
          : `<span class="mono-chip" style="word-break:break-all;">${escapeHtml(item.source_ari || '—')}</span>`
      }
    </div>

    <div class="drawer-section">
      <h4>Stored Normalized Excerpt (Checked by Stage 4 Verifier)</h4>
      <div class="excerpt-box">${escapeHtml(excerptText)}</div>
    </div>

    <div class="drawer-section">
      <h4>Gate Checks Citing ${escapeHtml(item.evidence_id)}</h4>
      ${
        citingChecks.length > 0
          ? citingChecks
              .map(
                (c) =>
                  `<div style="margin-bottom:6px;"><span class="lozenge lozenge-${escapeHtml(c.verdict)}">${escapeHtml(c.verdict)}</span> <code>${escapeHtml(c.check_id)}</code></div>`
              )
              .join('')
          : '<div class="brand-sub">No gate checks currently cite this evidence item.</div>'
      }
    </div>

    <div class="drawer-section">
      <h4>Stage 4 Live Evidence Ablation Test (T13)</h4>
      <p class="brand-sub" style="margin-bottom:8px;">
        Strip <code>${escapeHtml(item.evidence_id)}</code> from the evidence bundle in memory and re-run Stage 4 verification to prove the verdict genuinely depends on cited evidence.
      </p>
      <button id="runAblationBtn" class="btn btn-danger-soft btn-sm" type="button">
        Test Ablation: Strip ${escapeHtml(item.evidence_id)}
      </button>
      <div id="ablationResultHost"></div>
    </div>
  `;

  document.getElementById('runAblationBtn').addEventListener('click', () =>
    executeLiveAblation(item.evidence_id)
  );

  el.drawerBackdrop.classList.add('open');
  el.traceDrawer.classList.add('open');
}

function closeForensicDrawer() {
  el.drawerBackdrop.classList.remove('open');
  el.traceDrawer.classList.remove('open');
  state.drawerEvidenceId = null;
}

async function executeLiveAblation(evidenceId) {
  const host = document.getElementById('ablationResultHost');
  if (!host || !state.currentReport?.audit_id) return;
  host.innerHTML = '<div class="ablation-result">Running Stage 4 ablation re-check…</div>';

  try {
    const res = await invoke('runAblation', {
      auditId: state.currentReport.audit_id,
      targetEvidenceIds: [evidenceId],
    });
    const affectedHtml =
      (res.affectedChecks || []).length > 0
        ? res.affectedChecks
            .map(
              (c) =>
                `<div style="margin-top:6px;">
                   <code>${escapeHtml(c.checkId)}</code>:
                   <span class="lozenge lozenge-${escapeHtml(c.beforeVerdict)}">${escapeHtml(c.beforeVerdict)}</span>
                   →
                   <span class="lozenge lozenge-${escapeHtml(c.afterVerdict)}">${escapeHtml(c.afterVerdict)}</span>
                   <span class="lozenge lozenge-NEUTRAL">${escapeHtml(c.verificationTrace || '')}</span>
                 </div>`
            )
            .join('')
        : '<div style="margin-top:6px;">No L1–L3 checks depended exclusively on this item.</div>';

    host.innerHTML = `
      <div class="ablation-result">
        <div>
          <strong>Verdict Shift:</strong>
          <span class="lozenge lozenge-${escapeHtml(res.baselineVerdict)}">${escapeHtml(res.baselineVerdict)}</span>
          →
          <span class="lozenge lozenge-${escapeHtml(res.ablatedVerdict)}">${escapeHtml(res.ablatedVerdict)}</span>
          ${res.flippedFromReady ? '<span class="lozenge lozenge-READY" style="margin-left:4px;">READY FLIPPED (PASS)</span>' : ''}
        </div>
        <div style="margin-top:6px;">
          New Bundle SHA-256: <span class="mono-chip">${escapeHtml(shortHash(res.ablatedBundleSha256))}</span>
        </div>
        ${affectedHtml}
      </div>
    `;
  } catch (err) {
    host.innerHTML = `<div class="ablation-result" style="color:var(--blocked-fg);">Ablation failed: ${escapeHtml(err?.message || err)}</div>`;
  }
}

// --- Commit-Token Waiver Modal ---

function openWaiverModal(checkId) {
  if (!state.currentReport?.audit_id || !state.currentReport?.bundle_sha256) {
    showToast('Cannot record waiver without a completed audit bundle hash.', 'error');
    return;
  }
  el.waiverCheckId.value = checkId;
  el.waiverBundleHash.value = state.currentReport.bundle_sha256;
  el.waiverControl.value = '';

  // Default expiry date = 7 days from today.
  const nextWeek = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000);
  el.waiverExpiry.value = nextWeek.toISOString().slice(0, 10);

  el.drawerBackdrop.classList.add('open');
  el.waiverModalWrap.classList.add('open');
}

function closeWaiverModal() {
  el.waiverModalWrap.classList.remove('open');
  if (!el.traceDrawer.classList.contains('open')) {
    el.drawerBackdrop.classList.remove('open');
  }
}

// --- Backend Calls ---

async function loadAuditReport(auditId) {
  if (!auditId) return null;
  const report = await invoke('getReport', { auditId });
  state.currentReport = report;
  renderAllReportViews();
  return report;
}

async function refreshHistory() {
  const audits = await invoke('listRecentAudits', { limit: 15 });
  state.recentAudits = Array.isArray(audits) ? audits : [];
  renderAuditHistory();
}

async function startLiveAudit() {
  stopPolling();
  const projectKey = el.projectKey.value.trim() || state.projectKey;
  const fixVersion = el.fixVersion.value.trim();
  if (!fixVersion) {
    showToast('Please enter a Fix Version before starting an audit.', 'error');
    return;
  }

  setBusy(true);
  showToast(`Queuing live audit for ${projectKey} / ${fixVersion}…`, 'info');
  try {
    const queued = await invoke('startAudit', { fixVersion, projectKey });
    const auditId = queued.audit_id;
    showToast(`Audit ${auditId} QUEUED — polling Forge SQL every 2 seconds…`, 'info');
    await loadAuditReport(auditId);
    await refreshHistory();

    let attempts = 0;
    state.pollTimer = setInterval(async () => {
      attempts += 1;
      try {
        const rep = await loadAuditReport(auditId);
        if (rep.status === 'COMPLETE') {
          stopPolling();
          setBusy(false);
          await refreshHistory();
          showToast(
            `Audit ${auditId} COMPLETE — Verdict: ${rep.verdict} (${rep.evidence_count} evidence items).`,
            rep.verdict === 'READY' ? 'success' : 'info'
          );
        } else if (rep.status === 'FAILED' || attempts >= 60) {
          stopPolling();
          setBusy(false);
          await refreshHistory();
          showToast(
            rep.status === 'FAILED'
              ? `Audit ${auditId} FAILED — check Forge logs.`
              : `Audit ${auditId} is still ${rep.status}; click Refresh History shortly.`,
            'error'
          );
        }
      } catch (pollErr) {
        stopPolling();
        setBusy(false);
        showToast(`Polling error: ${pollErr?.message || pollErr}`, 'error');
      }
    }, 2000);
  } catch (err) {
    setBusy(false);
    showToast(`Start audit failed: ${err?.message || err}`, 'error');
  }
}

async function quickCheckGate() {
  const fixVersion = el.fixVersion.value.trim();
  if (!fixVersion) {
    showToast('Enter a Fix Version to check.', 'error');
    return;
  }
  setBusy(true);
  try {
    const res = await invoke('checkGate', { fixVersion });
    showToast(
      `Gate verdict for "${fixVersion}": ${res.verdict} — ${res.reason}`,
      res.verdict === 'READY' ? 'success' : 'info'
    );
    if (res.audit_id) {
      await loadAuditReport(res.audit_id);
    }
  } catch (err) {
    showToast(`Gate check failed: ${err?.message || err}`, 'error');
  } finally {
    setBusy(false);
  }
}

async function runSeedScenario(scenario) {
  stopPolling();
  setBusy(true);
  showToast(`Seeding "${scenario}" demo audit in Forge SQL…`, 'info');
  try {
    const seeded = await invoke('seedDemoScenario', { scenario });
    state.currentReport = seeded;
    el.fixVersion.value = seeded.fix_version;
    await refreshHistory();
    renderAllReportViews();
    switchTab('scorecard');
    showToast(
      `Seeded ${seeded.fix_version} (${seeded.evidence_count} items) — Verdict: ${seeded.verdict}. Click any [E#] chip to inspect Forensic Trace or test Ablation.`,
      seeded.verdict === 'READY' ? 'success' : 'info'
    );
  } catch (err) {
    showToast(`Demo seed failed: ${err?.message || err}`, 'error');
  } finally {
    setBusy(false);
  }
}

function switchTab(tabKey) {
  document.querySelectorAll('.tab-btn').forEach((btn) => {
    const active = btn.dataset.tab === tabKey;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-selected', String(active));
  });
  document.querySelectorAll('.tab-panel').forEach((panel) => {
    panel.classList.toggle('active', panel.id === `tab-${tabKey}`);
  });
}

// --- Event Wiring ---

document.querySelectorAll('.tab-btn').forEach((btn) => {
  btn.addEventListener('click', () => switchTab(btn.dataset.tab));
});

el.verdictFilters.querySelectorAll('.pill-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.verdictFilter = btn.dataset.filter;
    el.verdictFilters.querySelectorAll('.pill-btn').forEach((b) =>
      b.classList.toggle('active', b === btn)
    );
    renderScorecard();
  });
});

el.evidenceSearch.addEventListener('input', () => {
  state.evidenceSearch = el.evidenceSearch.value;
  renderEvidenceTable();
});

el.evidenceKindFilter.addEventListener('change', () => {
  state.evidenceKind = el.evidenceKindFilter.value;
  renderEvidenceTable();
});

el.startAuditBtn.addEventListener('click', startLiveAudit);
el.checkGateBtn.addEventListener('click', quickCheckGate);
el.seedBlockedBtn.addEventListener('click', () => runSeedScenario('blocked'));
el.seedCleanBtn.addEventListener('click', () => runSeedScenario('clean'));
el.refreshHistoryBtn.addEventListener('click', refreshHistory);
el.toastClose.addEventListener('click', hideToast);

el.policyPackSelect.addEventListener('change', async () => {
  try {
    const updated = await invoke('setPolicyPack', { packId: el.policyPackSelect.value });
    state.activePolicyPack = updated;
    renderPolicyPacks();
    showToast(`Active policy pack saved: ${updated.pack.name}`, 'success');
  } catch (err) {
    showToast(`Policy pack update failed: ${err?.message || err}`, 'error');
  }
});

el.drawerCloseBtn.addEventListener('click', closeForensicDrawer);
el.waiverCloseBtn.addEventListener('click', closeWaiverModal);
el.waiverCancelBtn.addEventListener('click', closeWaiverModal);
el.drawerBackdrop.addEventListener('click', () => {
  closeForensicDrawer();
  closeWaiverModal();
});

el.waiverForm.addEventListener('submit', async (evt) => {
  evt.preventDefault();
  el.waiverSubmitBtn.disabled = true;
  try {
    const expiresIso = `${el.waiverExpiry.value}T23:59:59Z`;
    const res = await invoke('recordWaiver', {
      auditId: state.currentReport.audit_id,
      checkId: el.waiverCheckId.value,
      compensatingControl: el.waiverControl.value.trim(),
      expiresAt: expiresIso,
      expectedBundleSha256: el.waiverBundleHash.value,
    });
    closeWaiverModal();
    await loadAuditReport(state.currentReport.audit_id);
    await refreshHistory();
    showToast(
      `Waiver ${res.waiver.waiver_id} recorded via single-use commit_token (${res.commitTokenPreview}). Check flipped to CONDITIONAL (audit verdict: ${res.updatedVerdict}); carries forward to subsequent audit runs until expiry.`,
      'success'
    );
  } catch (err) {
    showToast(`Waiver rejected: ${err?.message || err}`, 'error');
  } finally {
    el.waiverSubmitBtn.disabled = false;
  }
});

el.switchAgentBtn.addEventListener('click', async () => {
  try {
    const res = await invoke('setAgentConfig', {
      activeAgent: el.agentSelect.value,
      rovoAvailable: el.rovoAvailable.checked,
    });
    const refreshed = await invoke('getAgents', {});
    renderAgents(refreshed.agents, refreshed.config);
    el.diagOut.textContent = JSON.stringify(res, null, 2);
    showToast(`Agent configuration updated (${res.activeAgent}).`, 'success');
  } catch (err) {
    showToast(`Agent config error: ${err?.message || err}`, 'error');
  }
});

el.runMigrationsBtn.addEventListener('click', async () => {
  el.diagOut.textContent = 'Running Forge SQL migrations…';
  try {
    const res = await invoke('runMigrations', {});
    el.diagOut.textContent = JSON.stringify(res, null, 2);
  } catch (err) {
    el.diagOut.textContent = `Error: ${err?.message || err}`;
  }
});

el.llmSmokeBtn.addEventListener('click', async () => {
  el.diagOut.textContent = 'Calling @forge/llm (claude-haiku-5-5)…';
  try {
    const res = await invoke('llmSmokeTest', {});
    el.diagOut.textContent = JSON.stringify(res, null, 2);
  } catch (err) {
    el.diagOut.textContent = `Error: ${err?.message || err}`;
  }
});

el.graphSmokeBtn.addEventListener('click', async () => {
  el.diagOut.textContent = 'Querying Atlassian Teamwork Graph…';
  try {
    const res = await invoke('graphSmokeTest', {});
    el.diagOut.textContent = JSON.stringify(res, null, 2);
  } catch (err) {
    el.diagOut.textContent = `Error: ${err?.message || err}`;
  }
});

// --- Bootstrap Console on Load ---

async function bootstrap() {
  try {
    let contextProjectKey = '';
    try {
      const viewContext = await view.getContext();
      contextProjectKey = viewContext?.extension?.project?.key || '';
    } catch (e) { /* resolver context fallback */ }
    const ctx = await invoke('getConsoleContext', { projectKey: contextProjectKey });
    state.projectKey = ctx.projectKey || contextProjectKey || '';
    state.accountId = ctx.accountId || null;
    state.versions = ctx.versions || [];
    state.recentAudits = ctx.recentAudits || [];
    state.policyPacks = ctx.policyPacks || [];
    state.activePolicyPack = ctx.activePolicyPack || null;

    el.contextProjectBadge.textContent = `Project: ${state.projectKey}`;
    el.projectKey.value = state.projectKey;
    if (state.versions.length > 0) {
      el.fixVersion.value = state.versions[0].name;
    }

    renderPolicyPacks();
    renderVersionsDatalist();
    renderAgents(ctx.agents, ctx.agentConfig);
    renderAuditHistory();

    // Auto-load the latest COMPLETE audit so the Console opens straight to live data.
    const latestComplete = state.recentAudits.find((a) => a.status === 'COMPLETE');
    if (latestComplete) {
      await loadAuditReport(latestComplete.audit_id);
    }
  } catch (err) {
    showToast(`Console init notice: ${err?.message || err}`, 'error');
  }
}

bootstrap();
