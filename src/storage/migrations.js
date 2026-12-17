// ShipGate — Forge SQL schema, migrations v001 + v002 (SHIP-17, Sprint 1).
// Canonical 7 tables from the merged plan (final-plan.md).
// Rules the DDL follows:
// - NO foreign keys (Forge SQL rule, verified in the spike).
// - Idempotent: every statement is CREATE TABLE IF NOT EXISTS, so
//   re-running the migration is safe. v002 adds the raw_excerpt
//   column only when INFORMATION_SCHEMA says it is missing.
// - JSON payloads (telemetry_json, rule_spec_json, evidence_ids) are
//   stored as TEXT — the DAL serializes with JSON.stringify. TEXT
//   avoids any JSON-type question in Forge SQL / TiDB.
// - All identifiers are backticked: `engine` is a MySQL keyword and
//   sits in custom_rules as a column name.
// - Timestamps are server-side: DEFAULT CURRENT_TIMESTAMP, with
//   ON UPDATE CURRENT_TIMESTAMP on updated_at.
import { sql } from '@forge/sql';

export const MIGRATION_VERSION = 3;

const TABLES = {
  audits: `CREATE TABLE IF NOT EXISTS \`audits\` (
    \`audit_id\` VARCHAR(64) NOT NULL,
    \`fix_version\` VARCHAR(128) NOT NULL,
    \`status\` VARCHAR(32) NOT NULL,
    \`bundle_sha256\` VARCHAR(64),
    \`verdict\` VARCHAR(16),
    \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    \`updated_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (\`audit_id\`),
    INDEX \`idx_audits_fix_version\` (\`fix_version\`)
  )`,
  evidence_items: `CREATE TABLE IF NOT EXISTS \`evidence_items\` (
    \`audit_id\` VARCHAR(64) NOT NULL,
    \`evidence_id\` VARCHAR(16) NOT NULL,
    \`kind\` VARCHAR(32) NOT NULL,
    \`source_ari\` VARCHAR(256),
    \`summary\` VARCHAR(512),
    \`sha256\` VARCHAR(64) NOT NULL,
    \`captured_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (\`audit_id\`, \`evidence_id\`)
  )`,
  gate_results: `CREATE TABLE IF NOT EXISTS \`gate_results\` (
    \`audit_id\` VARCHAR(64) NOT NULL,
    \`check_id\` VARCHAR(64) NOT NULL,
    \`verdict\` VARCHAR(16) NOT NULL,
    \`reason\` VARCHAR(1024),
    \`owner_account_id\` VARCHAR(128),
    \`evidence_ids\` TEXT,
    \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (\`audit_id\`, \`check_id\`)
  )`,
  waivers: `CREATE TABLE IF NOT EXISTS \`waivers\` (
    \`waiver_id\` VARCHAR(64) NOT NULL,
    \`audit_id\` VARCHAR(64) NOT NULL,
    \`check_id\` VARCHAR(64) NOT NULL,
    \`approver_account_id\` VARCHAR(128) NOT NULL,
    \`compensating_control\` VARCHAR(1024),
    \`expires_at\` TIMESTAMP NOT NULL,
    \`status\` VARCHAR(16) NOT NULL DEFAULT 'ACTIVE',
    \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (\`waiver_id\`),
    INDEX \`idx_waivers_audit\` (\`audit_id\`, \`status\`)
  )`,
  commit_tokens: `CREATE TABLE IF NOT EXISTS \`commit_tokens\` (
    \`token\` VARCHAR(128) NOT NULL,
    \`audit_id\` VARCHAR(64) NOT NULL,
    \`bundle_sha256\` VARCHAR(64) NOT NULL,
    \`action\` VARCHAR(64) NOT NULL,
    \`expires_at\` TIMESTAMP NOT NULL,
    \`used_at\` TIMESTAMP NULL,
    \`created_by\` VARCHAR(128),
    \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (\`token\`),
    INDEX \`idx_tokens_audit\` (\`audit_id\`)
  )`,
  deploy_soak_events: `CREATE TABLE IF NOT EXISTS \`deploy_soak_events\` (
    \`soak_id\` VARCHAR(64) NOT NULL,
    \`audit_id\` VARCHAR(64) NOT NULL,
    \`fix_version\` VARCHAR(128) NOT NULL,
    \`state\` VARCHAR(32) NOT NULL,
    \`reversibility_verdict\` VARCHAR(32),
    \`telemetry_json\` TEXT,
    \`dual_gate_pass_count\` INT NOT NULL DEFAULT 0,
    \`updated_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (\`soak_id\`),
    INDEX \`idx_soak_audit\` (\`audit_id\`)
  )`,
  custom_rules: `CREATE TABLE IF NOT EXISTS \`custom_rules\` (
    \`rule_id\` VARCHAR(64) NOT NULL,
    \`phase\` VARCHAR(16) NOT NULL,
    \`engine\` VARCHAR(32) NOT NULL,
    \`lifecycle_state\` VARCHAR(32) NOT NULL DEFAULT 'DRAFT',
    \`rule_spec_json\` TEXT NOT NULL,
    \`origin_incident_ari\` VARCHAR(256),
    \`true_positives\` INT NOT NULL DEFAULT 0,
    \`false_positives\` INT NOT NULL DEFAULT 0,
    \`created_by\` VARCHAR(128),
    \`promoted_by\` VARCHAR(128),
    \`created_at\` TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    PRIMARY KEY (\`rule_id\`),
    INDEX \`idx_rules_lifecycle\` (\`lifecycle_state\`)
  )`,
};

// v002 (Nov 30, Stage 1 patch): evidence_items.raw_excerpt (TEXT) —
// the full normalized chunk text (cap 6000 chars). Without it, Stage 2
// rules, the Stage 4 quote check, the Forensic Trace drawer and
// inspect_evidence_item could only see the 500-char summary, and any
// quote past char 500 would fail or be missed. Idempotent: the column
// is added only when INFORMATION_SCHEMA says it is missing.
// v003: audits.project_key — verdicts/waivers are scoped per project;
// same Fix Version name in two projects previously collided.
async function ensureProjectKeyColumn() {
  const check = await sql.executeRaw(
    `SELECT COUNT(*) AS n FROM INFORMATION_SCHEMA.COLUMNS ` +
      `WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'audits' ` +
      `AND COLUMN_NAME = 'project_key'`
  );
  const exists = check.rows && check.rows[0] ? Number(check.rows[0].n) > 0 : false;
  if (exists) return false;
  await sql.executeDDL('ALTER TABLE `audits` ADD COLUMN `project_key` VARCHAR(32)');
  console.log('migration v3: added audits.project_key');
  return true;
}

async function ensureRawExcerptColumn() {
  const check = await sql.executeRaw(
    `SELECT COUNT(*) AS n FROM INFORMATION_SCHEMA.COLUMNS ` +
      `WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'evidence_items' ` +
      `AND COLUMN_NAME = 'raw_excerpt'`
  );
  const exists = check.rows && check.rows[0] ? Number(check.rows[0].n) > 0 : false;
  if (exists) {
    console.log('migration v2: evidence_items.raw_excerpt already present');
    return false;
  }
  await sql.executeDDL('ALTER TABLE `evidence_items` ADD COLUMN `raw_excerpt` TEXT');
  console.log('migration v2: added evidence_items.raw_excerpt');
  return true;
}

// True when a Forge SQL error means "this table does not exist yet"
// (fresh installation whose schema was never created). Forge/MySQL
// surface this in more than one shape — an error code, a numeric
// errno (1146), or only the message text — so check all three.
export function isNoSuchTableError(error) {
  if (!error) return false;
  if (error.code === 'ER_NO_SUCH_TABLE') return true;
  if (Number(error.errno) === 1146) return true;
  const message = String(error.message || error);
  return (
    message.includes('ER_NO_SUCH_TABLE') ||
    /table\s+['`][^'`]+['`]\s+doesn't exist/i.test(message) ||
    /table\s+['`][^'`]+['`]\s+does not exist/i.test(message)
  );
}

// Runs every CREATE TABLE via executeDDL, then the v002 column step,
// then proves each table is queryable with a COUNT(*). Safe to re-run.
// Returns per-table row counts (0 on a fresh install) so the caller
// can show real proof.
export async function runMigrations() {
  const tables = [];
  for (const [name, ddl] of Object.entries(TABLES)) {
    await sql.executeDDL(ddl);
    const res = await sql.executeRaw(`SELECT COUNT(*) AS n FROM \`${name}\``);
    const n = res.rows && res.rows[0] ? res.rows[0].n : null;
    console.log(`migration v${MIGRATION_VERSION}: table ${name} ready (${n} rows)`);
    tables.push({ table: name, rows: n });
  }
  const rawExcerptAdded = await ensureRawExcerptColumn();
  const projectKeyAdded = await ensureProjectKeyColumn();
  return { version: MIGRATION_VERSION, tables, rawExcerptAdded, projectKeyAdded };
}

// --- ensureSchema: create the schema before first use, once ---
//
// Root cause this fixes: runMigrations was only reached from the
// console resolver (ensureSqlReady / manual Run Migrations), so a
// fresh installation hit through rovo:mcp / Rovo actions first —
// before anyone opened the Console — failed every read with
// ER_NO_SUCH_TABLE (`audits` doesn't exist) and surfaced as
// MCP_OPERATION_FAILED. Every MCP/read handler now awaits
// ensureSchema() before touching a table.
//
// Idempotent twice over: runMigrations itself is CREATE TABLE IF
// NOT EXISTS, and the in-flight promise is cached per function
// instance, so concurrent handlers share one migration run and
// later handlers on a warm instance skip it entirely. A failed run
// clears the cache so the next handler retries instead of replaying
// the same rejection forever. The optional runner parameter exists
// for offline tests; production callers pass nothing.
let schemaPromise = null;

export function ensureSchema(runner = runMigrations) {
  if (!schemaPromise) {
    schemaPromise = Promise.resolve()
      .then(runner)
      .catch((error) => {
        schemaPromise = null;
        throw error;
      });
  }
  return schemaPromise;
}

// Forget the cached migration run. Used by the ER_NO_SUCH_TABLE
// retry below (schema may have been created in a different
// installation database than the one this instance migrated) and
// by tests.
export function resetSchemaCache() {
  schemaPromise = null;
}

// Run a read operation with the schema guaranteed first. If the
// operation (or the schema check itself) still hits
// ER_NO_SUCH_TABLE — e.g. this warm instance migrated a different
// installation DB, or a table was dropped after the cached run —
// force one fresh migration run and retry the operation exactly
// once. Any other error, and a second failure, propagates to the
// caller, whose job is to fail soft (UNKNOWN/empty) rather than
// throw MCP_OPERATION_FAILED at an MCP client. The optional deps
// exist for offline tests; production callers pass nothing.
export async function runWithSchemaRetry(operation, deps = {}) {
  const ensure = deps.ensureSchema || ensureSchema;
  const migrate =
    deps.runMigrations ||
    (async () => {
      resetSchemaCache();
      return ensureSchema();
    });
  try {
    await ensure();
    return await operation();
  } catch (error) {
    if (!isNoSuchTableError(error)) throw error;
    console.log(
      'runWithSchemaRetry: ER_NO_SUCH_TABLE — running migrations and retrying once'
    );
    await migrate();
    return operation();
  }
}
