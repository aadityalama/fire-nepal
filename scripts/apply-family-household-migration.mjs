#!/usr/bin/env node
/**
 * Apply family household migration — PRODUCTION GATED.
 *
 * Default behavior: print the target project + instructions and exit 0 without writing.
 * Apply only when CONFIRM_PRODUCTION_FAMILY_MIGRATION=YES and DB credentials are set.
 *
 * Credentials (one of):
 *   - SUPABASE_DB_URL / DATABASE_URL
 *   - SUPABASE_DB_PASSWORD + NEXT_PUBLIC_SUPABASE_URL (builds direct URI)
 *
 * Never commits unrelated migrations. Never disables RLS. Never deletes data.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import pg from "pg";
import { loadDotEnvLocal } from "./load-dotenv-local.mjs";

loadDotEnvLocal();

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sqlPath = path.join(root, "supabase/migrations/20261128120000_family_household_reminders.sql");
const DEFAULT_PROJECT_REF = "mnxxcewvgnohsavojdzu";
const confirm = (process.env.CONFIRM_PRODUCTION_FAMILY_MIGRATION ?? "").trim() === "YES";

const projectUrl = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
const projectRefFromUrl = projectUrl.match(/https:\/\/([^.]+)\.supabase\.co/)?.[1] ?? "";
const projectRefFromEnv = (process.env.SUPABASE_PROJECT_REF ?? "").trim();
const projectRef = projectRefFromUrl || projectRefFromEnv || DEFAULT_PROJECT_REF;

function buildDbUrl() {
  const direct = (process.env.SUPABASE_DB_URL ?? process.env.DATABASE_URL ?? "").trim();
  if (direct) return direct;
  const password = (process.env.SUPABASE_DB_PASSWORD ?? "").trim();
  if (password.length >= 4 && projectRef.length === 20) {
    return `postgresql://postgres:${encodeURIComponent(password)}@db.${projectRef}.supabase.co:5432/postgres`;
  }
  return "";
}

const REQUIRED_TABLES = [
  "family_households",
  "family_household_members",
  "family_household_invitations",
  "family_reminder_shares",
  "family_notifications",
  "family_notification_deliveries",
  "family_ping_batches",
];

console.log("\n--- family household migration ---\n");
console.log(`projectRef: ${projectRef}`);
console.log(`supabase:   https://${projectRef}.supabase.co`);
console.log(`sql:        ${path.relative(root, sqlPath)}`);
console.log(`confirm:    ${confirm ? "YES (will apply)" : "no (dry instructions only)"}`);
console.log(
  "\nThis project ref is the production FIRE Nepal database used by live + Vercel Preview.",
);
console.log("Isolated staging is not configured in-repo. Do not apply without operator approval.\n");

if (!confirm) {
  console.log("Manual steps (approved operators only):");
  console.log("  1. Open https://supabase.com/dashboard/project/" + projectRef + "/sql/new");
  console.log("  2. Paste supabase/migrations/20261128120000_family_household_reminders.sql");
  console.log("  3. Run once, then npm run db:verify:family-household");
  console.log("  4. Or re-run with CONFIRM_PRODUCTION_FAMILY_MIGRATION=YES and SUPABASE_DB_URL set");
  console.log("\nSee docs/family-household-migration-runbook.md\n");
  process.exit(0);
}

const dbUrl = buildDbUrl();
if (!dbUrl) {
  console.error(
    "FAIL: CONFIRM set but missing SUPABASE_DB_URL (or SUPABASE_DB_PASSWORD + NEXT_PUBLIC_SUPABASE_URL)",
  );
  process.exit(1);
}

if (projectRef !== DEFAULT_PROJECT_REF) {
  console.warn(
    `WARN: projectRef ${projectRef} differs from repo default ${DEFAULT_PROJECT_REF} — double-check before continuing.`,
  );
}

const sql = fs.readFileSync(sqlPath, "utf8");
const client = new pg.Client({ connectionString: dbUrl, ssl: { rejectUnauthorized: false } });

await client.connect();
try {
  await client.query("begin");
  await client.query(sql);
  await client.query("commit");
  console.log("OK: migration applied.");

  const { rows } = await client.query(
    `select table_name
     from information_schema.tables
     where table_schema = 'public'
       and table_name = any($1::text[])
     order by table_name`,
    [REQUIRED_TABLES],
  );
  const found = rows.map((r) => r.table_name);
  const missing = REQUIRED_TABLES.filter((t) => !found.includes(t));
  if (missing.length) {
    console.error("FAIL: missing tables after apply:", missing.join(", "));
    process.exit(1);
  }
  console.log(`OK: all ${REQUIRED_TABLES.length} family tables present.`);
  console.log(JSON.stringify({ ok: true, projectRef, tables: found }, null, 2));
} catch (e) {
  await client.query("rollback").catch(() => {});
  console.error(JSON.stringify({ ok: false, error: String(e?.message || e) }, null, 2));
  process.exit(1);
} finally {
  await client.end();
}
