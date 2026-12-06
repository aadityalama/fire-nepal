#!/usr/bin/env node
/**
 * Staging migration dry-run: prints migrations that would be applied, applies nothing.
 * Loads `.env.staging.local` only (never `.env.local`).
 *
 * CLI: supabase@3.5.0 with `--remote=<postgres-url>` (Supabase CLI v3 remote targeting).
 *
 * Usage:
 *   node scripts/dry-run-staging-schema.mjs
 */
import { getRepoRoot } from "./load-dotenv-local.mjs";
import { getStagingEnvPath, loadDotEnvStaging } from "./load-dotenv-staging.mjs";
import {
  assertStagingTarget,
  printAssertResult,
} from "./staging/assert-staging-target.mjs";
import {
  STAGING_SUPABASE_CLI_SPEC,
  buildDbPushArgs,
  runNpxSupabase,
} from "./staging/supabase-cli.mjs";

const stagingEnv = loadDotEnvStaging();
if (!stagingEnv.loaded) {
  console.error(`FAIL  Missing ${getStagingEnvPath()}`);
  console.error("      Follow docs/auth/passkeys-staging-macbook-setup.md");
  process.exit(1);
}

const guard = assertStagingTarget(process.env, { requireConfirmPush: false });
printAssertResult(guard);
if (!guard.ok) {
  console.error("\nDry-run refused. Production was not targeted.");
  process.exit(1);
}

const dbUrl = (process.env.STAGING_SUPABASE_DB_URL || process.env.SUPABASE_DB_URL || "").trim();
const root = getRepoRoot();

let args;
try {
  args = buildDbPushArgs({ dbUrl, dryRun: true, yes: true });
} catch (e) {
  console.error(`FAIL  ${e instanceof Error ? e.message : String(e)}`);
  process.exit(1);
}

console.log(`\n--- supabase db push --dry-run via ${STAGING_SUPABASE_CLI_SPEC} (--remote=<url>; no apply) ---\n`);
const dry = runNpxSupabase(args, { cwd: root, env: process.env });

if (dry.status !== 0) {
  console.error("\nDry-run failed. No migrations were applied by this script.");
  if ((dry.stderr || "").includes("inbucket")) {
    console.error("Hint: supabase/config.toml must use [local_smtp], not [inbucket] (CLI v3).");
  }
  process.exit(dry.status ?? 1);
}

console.log("\nDRY-RUN OK — review the printed migration list, then explicitly approve apply.");
console.log(
  "Apply later only with: FIRE_NEPAL_DB_TARGET=staging CONFIRM_STAGING_SCHEMA_PUSH=I_UNDERSTAND_STAGING_ONLY npm run db:push:staging",
);
process.exit(0);
