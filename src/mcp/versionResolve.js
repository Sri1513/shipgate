// Normalize agent-supplied Fix Version names.
//
// Rovo/MCP callers often pass "<PROJECTKEY> <version>" (for example
// "MOBL Version 1.0") even though Jira's actual version name is only
// "Version 1.0". Auditing the prefixed string finds zero issues and
// fails closed as UNKNOWN, so resolve against the project's real
// version list first (exact, then longest suffix), and only then fall
// back to stripping a known project-key prefix.

const PROJECT_KEY_RE = /^[A-Z][A-Z0-9_]{1,9}$/;

function clean(value) {
  return String(value || '').trim().replace(/\s+/g, ' ');
}

export function candidateProjectKey(fixVersion, explicitProjectKey) {
  const explicit = clean(explicitProjectKey).toUpperCase();
  if (explicit) return explicit;
  const fv = clean(fixVersion);
  const m = fv.match(/^([A-Z][A-Z0-9_]{1,9})[\s:–—-]+(.+)$/);
  return m ? m[1] : null;
}

export function normalizeFixVersion(fixVersion, projectKey, versionNames = []) {
  const input = clean(fixVersion);
  if (!input) return { fixVersion: null, projectKey: candidateProjectKey(input, projectKey), normalized: false };
  const key = candidateProjectKey(input, projectKey);
  const names = (versionNames || []).map(clean).filter(Boolean);

  // Exact match wins: a version may legitimately start with the key.
  const exact = names.find((n) => n.toLowerCase() === input.toLowerCase());
  if (exact) return { fixVersion: exact, projectKey: key, normalized: exact !== input };

  // Longest suffix match: "MOBL Version 1.0" -> "Version 1.0".
  const suffix = names
    .filter((n) => input.toLowerCase().endsWith(` ${n.toLowerCase()}`))
    .sort((a, b) => b.length - a.length)[0];
  if (suffix) return { fixVersion: suffix, projectKey: key, normalized: true };

  // No version list (or no match): strip a known "<KEY> " prefix.
  if (key && PROJECT_KEY_RE.test(key)) {
    const stripped = input.replace(new RegExp(`^${key}[\\s:–—-]+`, 'i'), '').trim();
    if (stripped && stripped !== input) {
      return { fixVersion: stripped, projectKey: key, normalized: true };
    }
  }
  return { fixVersion: input, projectKey: key, normalized: false };
}
