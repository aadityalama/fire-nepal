#!/usr/bin/env node
/**
 * Apply ALL repo migrations to the STAGING Supabase database only.
 * Schema/objects only — does not copy production customer data (seed.sql is empty).
 *
 * CLI: supabase@3.5.0 with `--remote=<postgres-url>` (Supabase CLI v3 remote targeting).
 *
 * Refuses to run unless:
 *   FIRE_NEPAL_DB_TARGET=staging
 *   CONFIRM_STAGING_SCHEMA_PUSH=I_UNDERSTAND_STAGING_ONLY
 *   staging project ref ≠ production project ref
 *
 * Usage (after dry-run passes + explicit approval):
 *   FIRE_NEPAL_DB_TARGET=staging \\
 *   CONFIRM_STAGING_SCHEMA_PUSH=I_UNDERSTAND_STAGING_ONLY \\
 *   node scripts/push-staging-schema.mjs
 */
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { getRepoRoot } from "./load-dotenv-local.mjs";
import { getStagingEnvPath, loadDotEnvStaging } from "./load-dotenv-staging.mjs";
import {
  assertStagingTarget,
  printAssertResult,
} from "./staging/assert-staging-target.mjs";
import {
  STAGING_SUPABASE_CLI_SPEC,
  buildDbPushArgs,
  buildMigrationListArgs,
  runNpxSupabase,
} from "./staging/supabase-cli.mjs";

const stagingEnv = loadDotEnvStaging();
if (!stagingEnv.loaded) {
  console.error(`FAIL  Missing ${getStagingEnvPath()} — refusing push.`);
  process.exit(1);
}

const root = getRepoRoot();
const migrationsDir = join(root, "supabase", "migrations");

function trim(v) {
  return typeof v === "string" ? v.trim() : "";
}

const guard = assertStagingTarget(process.env, { requireConfirmPush: true });
printAssertResult(guard);
if (!guard.ok) {
  console.error("\nRefusing schema push. Fix guards above. Production was not modified.");
  process.exit(1);
}

const dbUrl = trim(process.env.STAGING_SUPABASE_DB_URL || process.env.SUPABASE_DB_URL);
const url = trim(process.env.STAGING_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL);
const service = trim(
  process.env.STAGING_SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY,
);

const migrations = readdirSync(migrationsDir)
  .filter((f) => f.endsWith(".sql"))
  .sort();
console.log(`\n--- Applying ${migrations.length} migrations to STAGING only (${STAGING_SUPABASE_CLI_SPEC}) ---\n`);

let pushArgs;
let listArgs;
try {
  pushArgs = buildDbPushArgs({ dbUrl, dryRun: false, yes: true });
  listArgs = buildMigrationListArgs({ dbUrl });
} catch (e) {
  console.error(`FAIL  ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}

const push = runNpxSupabase(pushArgs, { cwd: root, env: process.env });
if (push.status !== 0) {
  console.error("\nstaging db push failed. Production was not targeted by this script's guards.");
  if ((push.stderr || "").includes("inbucket")) {
    console.error("Hint: supabase/config.toml must use [local_smtp], not [inbucket] (CLI v3).");
  }
  process.exit(push.status ?? 1);
}

console.log("\n--- migration list (staging) ---\n");
const list = runNpxSupabase(listArgs, { cwd: root, env: process.env });
if (list.status !== 0) {
  console.error("\nmigration list failed after push.");
  process.exit(list.status ?? 1);
}

console.log("\n--- post-push table probes (service role) ---\n");
const admin = createClient(url, service, {
  auth: { persistSession: false, autoRefreshToken: false },
});
const required = ["user_profiles", "membership_requests", "profiles"];
let failed = false;
for (const table of required) {
  const { error } = await admin.from(table).select("*").limit(1);
  if (
    error &&
    ((error.message || "").toLowerCase().includes("does not exist") ||
      error.code === "42P01" ||
      error.code === "PGRST205")
  ) {
    console.error(`MISSING ${table}: ${error.message}`);
    failed = true;
  } else if (error) {
    console.log(`OK      ${table} (reachable; ${error.code || "ok/rls"})`);
  } else {
    console.log(`OK      ${table}`);
  }
}

if (failed) {
  console.error("\nStaging schema push completed but required tables are missing.");
  process.exit(1);
}

console.log("\nDONE  Staging schema applied. No production data was copied.");
console.log("NEXT  Create a dedicated staging test user in the staging Auth project and continue Face ID tests.");
process.exit(0);
