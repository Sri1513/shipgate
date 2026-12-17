// ShipGate — user authorization gate before asApp() reads.
//
// Marketplace security requirement (AMS-83711, Custom-Check-
// Authorization): before invoking asApp() on actions that require
// user-specific permissions, verify the invoking user actually has
// permission for the target resource. ShipGate's user-invoked entry
// points (Rovo actions, rovo:mcp tools, Console resolver) resolve a
// Jira project and then crawl it asApp() — so the gate is: the
// invoking user must hold BROWSE_PROJECTS on that exact project.
//
// How: resolve the project id as the user (api.asUser() — Jira
// itself refuses projects the user cannot browse), then confirm
// BROWSE_PROJECTS with the Forge Authorize API
// (authorize().onJira(...), which calls the Jira bulk permissions
// API for the current user). Fail-closed: any lookup failure,
// missing permission, or thrown error denies, and callers return
// UNKNOWN without touching asApp().
//
// The async audit consumer has no user context and cannot run this
// check; it only processes audits that were authorized here at
// enqueue time (startReleaseAudit) or inline (checkReleaseGate).
import api, { authorize, route } from '@forge/api';

// authorize().onJira resolves to the bulk-permissions result: an
// array of { permission, projects?: number[], issues?: number[] }
// (docs type it as a single object; handle both). Permission is
// granted only when the exact project id is listed.
export function browsePermissionGranted(result, projectId) {
  const entries = Array.isArray(result) ? result : result ? [result] : [];
  const wanted = Number(projectId);
  return entries.some(
    (entry) =>
      entry &&
      entry.permission === 'BROWSE_PROJECTS' &&
      Array.isArray(entry.projects) &&
      entry.projects.some((id) => Number(id) === wanted)
  );
}

export async function authorizeProjectBrowse(projectKey, deps = {}) {
  const apiClient = deps.api || api;
  const authorizeFn = deps.authorize || authorize;
  const key = String(projectKey || '').trim().toUpperCase();
  if (!key) {
    return { authorized: false, projectKey: key, reason: 'No project key given.' };
  }
  try {
    // Resolve key -> numeric id as the invoking user. A project the
    // user cannot browse 404s here, before any asApp() call.
    const res = await apiClient
      .asUser()
      .requestJira(route`/rest/api/3/project/${key}`, {});
    if (!res.ok) {
      return {
        authorized: false,
        projectKey: key,
        reason: `Project ${key} is not visible to the invoking user (HTTP ${res.status}).`,
      };
    }
    const project = await res.json();
    const projectId = project && project.id;
    if (!projectId) {
      return {
        authorized: false,
        projectKey: key,
        reason: `Project ${key} lookup returned no id.`,
      };
    }
    const result = await authorizeFn().onJira([
      { permissions: ['BROWSE_PROJECTS'], projects: [projectId] },
    ]);
    if (!browsePermissionGranted(result, projectId)) {
      return {
        authorized: false,
        projectKey: key,
        projectId,
        reason: `Invoking user does not hold BROWSE_PROJECTS on project ${key}.`,
      };
    }
    return { authorized: true, projectKey: key, projectId };
  } catch (error) {
    // Fail-closed: no user context (or any platform error) means no
    // asApp() crawl. UNKNOWN, never a silent pass.
    return {
      authorized: false,
      projectKey: key,
      reason: `Authorization check failed: ${String(error?.message || error).slice(0, 200)}`,
    };
  }
}
