// ShipGate — Forge SQL schema, migration v001 (SHIP-17, Sprint 1).
// Canonical 7 tables from the merged plan (final-plan.md).
// Rules the DDL follows:
// - NO foreign keys (Forge SQL rule, verified in the spike).
// - Idempotent: every statement is CREATE TABLE IF NOT EXISTS, so
//   re-running the migration is safe (v002 will add a version table
//   if a later change needs one; v001 has none).
// - JSON payloads (telemetry_json, rule_spec_json, evidence_ids) are
//   stored as TEXT — the DAL serializes with JSON.stringify. TEXT
//   avoids any JSON-type question in Forge SQL / TiDB.
// - All identifiers are backticked: `engine` is a MySQL keyword and
//   sits in custom_rules as a column name.
// - Timestamps are server-side: DEFAULT CURRENT_TIMESTAMP, with
//   ON UPDATE CURRENT_TIMESTAMP on updated_at.
import { sql } from '@forge/sql';

export const MIGRATION_VERSION = 1;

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

// Runs every CREATE TABLE via executeDDL, then proves each table is
// queryable with a COUNT(*). Safe to re-run. Returns per-table row
// counts (0 on a fresh install) so the caller can show real proof.
export async function runMigrations() {
  const tables = [];
  for (const [name, ddl] of Object.entries(TABLES)) {
    await sql.executeDDL(ddl);
    const res = await sql.executeRaw(`SELECT COUNT(*) AS n FROM \`${name}\``);
    const n = res.rows && res.rows[0] ? res.rows[0].n : null;
    console.log(`migration v${MIGRATION_VERSION}: table ${name} ready (${n} rows)`);
    tables.push({ table: name, rows: n });
  }
  return { version: MIGRATION_VERSION, tables };
}
