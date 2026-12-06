#!/usr/bin/env node
/**
 * Staging migration dry-run: prints migrations that would be applied, applies nothing.
 * Loads `.env.staging.local` only (never `.env.local`).
 *
 * Usage:
 *   node scripts/dry-run-staging-schema.mjs
 */
import { spawnSync } from "node:child_process";
import { getRepoRoot } from "./load-dotenv-local.mjs";
import { getStagingEnvPath, loadDotEnvStaging } from "./load-dotenv-staging.mjs";
import {
  assertStagingTarget,
  printAssertResult,
} from "./staging/assert-staging-target.mjs";

const stagingEnv = loadDotEnvStaging();
if (!stagingEnv.loaded) {
  console.error(`FAIL  Missing ${getStagingEnvPath()}`);
  console.error("      Follow docs/auth/passkeys-staging-macbook-setup.md");
  process.exit(1);
}

process.env.SUPABASE_CLI_DISABLE_TELEMETRY = process.env.SUPABASE_CLI_DISABLE_TELEMETRY ?? "1";
process.env.DO_NOT_TRACK = process.env.DO_NOT_TRACK ?? "1";

const guard = assertStagingTarget(process.env, { requireConfirmPush: false });
printAssertResult(guard);
if (!guard.ok) {
  console.error("\nDry-run refused. Production was not targeted.");
  process.exit(1);
}

const dbUrl = (process.env.STAGING_SUPABASE_DB_URL || process.env.SUPABASE_DB_URL || "").trim();
const root = getRepoRoot();

console.log("\n--- supabase db push --dry-run (staging DB URL; no apply) ---\n");
const dry = spawnSync(
  "npx",
  ["--yes", "supabase@latest", "db", "push", "--db-url", dbUrl, "--dry-run", "--yes"],
  { stdio: "inherit", env: process.env, cwd: root },
);

if (dry.status !== 0) {
  console.error("\nDry-run failed. No migrations were applied by this script.");
  process.exit(dry.status ?? 1);
}

console.log("\nDRY-RUN OK — review the printed migration list, then explicitly approve apply.");
console.log(
  "Apply later only with: FIRE_NEPAL_DB_TARGET=staging CONFIRM_STAGING_SCHEMA_PUSH=I_UNDERSTAND_STAGING_ONLY npm run db:push:staging",
);
process.exit(0);
