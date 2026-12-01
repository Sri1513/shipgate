import { invoke } from '@forge/bridge';

const out = document.getElementById('out');
const fixVersionInput = document.getElementById('fixVersion');
const projectKeyInput = document.getElementById('projectKey');
let lastAuditId = null;

function show(label, value) {
  out.textContent = label + '\n' + JSON.stringify(value, null, 2);
}

function fixVersion() {
  return fixVersionInput.value.trim() || 'v0.1-spike';
}

function projectKey() {
  return projectKeyInput.value.trim() || 'SHIP';
}

document.getElementById('checkGate').addEventListener('click', async () => {
  show('check-release-gate …', await invoke('checkGate', { fixVersion: fixVersion() }));
});

document.getElementById('startAudit').addEventListener('click', async () => {
  const r = await invoke('startAudit', { fixVersion: fixVersion(), projectKey: projectKey() });
  lastAuditId = r.audit_id;
  show('start-release-audit …', r);
});

document.getElementById('getReport').addEventListener('click', async () => {
  show('get-audit-report …', await invoke('getReport', { auditId: lastAuditId }));
});

document.getElementById('llmSmoke').addEventListener('click', async () => {
  show('llm-smoke-test …', await invoke('llmSmokeTest', {}));
});

document.getElementById('graphSmoke').addEventListener('click', async () => {
  show('graph-smoke-test …', await invoke('graphSmokeTest', {}));
});

document.getElementById('runMigrations').addEventListener('click', async () => {
  show('run-migrations …', await invoke('runMigrations', {}));
});

// --- Agent switcher (SHIP-39) ---
const agentSelect = document.getElementById('agentSelect');
const agentStatus = document.getElementById('agentStatus');
const rovoAvailableInput = document.getElementById('rovoAvailable');

async function loadAgents() {
  const r = await invoke('getAgents', {});
  agentSelect.innerHTML = '';
  for (const a of r.agents) {
    const opt = document.createElement('option');
    opt.value = a.key;
    opt.textContent = `${a.label} (${a.status})`;
    opt.disabled = a.key === 'rovo' && !r.config.rovoAvailable;
    agentSelect.appendChild(opt);
  }
  agentSelect.value = r.config.activeAgent;
  rovoAvailableInput.checked = !!r.config.rovoAvailable;
  agentStatus.textContent = `Active agent: ${r.config.activeAgent} · Rovo available: ${r.config.rovoAvailable ? 'yes' : 'no'}`;
}

document.getElementById('switchAgent').addEventListener('click', async () => {
  const r = await invoke('setAgentConfig', { activeAgent: agentSelect.value, rovoAvailable: rovoAvailableInput.checked });
  show('set-agent-config …', r);
  await loadAgents();
});

loadAgents();
