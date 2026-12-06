#!/usr/bin/env node
/**
 * Pre-flight checks for FIRE Nepal staging Supabase schema setup.
 * Does NOT apply migrations. Does NOT read or copy production data.
 *
 * Required env (prefer STAGING_* names; fallbacks documented in assert-staging-target):
 *   FIRE_NEPAL_DB_TARGET=staging
 *   STAGING_SUPABASE_PROJECT_REF=
 *   STAGING_SUPABASE_URL=
 *   STAGING_SUPABASE_ANON_KEY=
 *   STAGING_SUPABASE_SERVICE_ROLE_KEY=
 *   STAGING_SUPABASE_DB_URL=
 *   FIRE_NEPAL_PRODUCTION_SUPABASE_REF=   (blocklist)
 *
 * Optional side-effect isolation checks (recommended):
 *   FAIL_IF_RESEND_CONFIGURED=1
 *   FAIL_IF_CRON_SECRET_CONFIGURED=1
 *   FAIL_IF_ADMIN_NOTIFICATION_EMAIL=1
 *
 * Usage:
 *   node scripts/verify-staging-schema-ready.mjs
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

const stagingEnv = loadDotEnvStaging();
if (!stagingEnv.loaded) {
  console.error(`FAIL  Missing ${getStagingEnvPath()}`);
  console.error("      Create it from .env.staging.local.example (never overwrite .env.local).");
  console.error("      See docs/auth/passkeys-staging-macbook-setup.md");
  process.exit(1);
}
console.log(`OK    Loaded staging env file (secrets not printed)`);

const root = getRepoRoot();
const migrationsDir = join(root, "supabase", "migrations");

function trim(v) {
  return typeof v === "string" ? v.trim() : "";
}

function listMigrations() {
  return readdirSync(migrationsDir)
    .filter((f) => f.endsWith(".sql"))
    .sort();
}

const guard = assertStagingTarget(process.env, { requireConfirmPush: false });
printAssertResult(guard);
if (!guard.ok) process.exit(1);

const url = trim(process.env.STAGING_SUPABASE_URL || process.env.NEXT_PUBLIC_SUPABASE_URL);
const anon = trim(process.env.STAGING_SUPABASE_ANON_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
const service = trim(
  process.env.STAGING_SUPABASE_SERVICE_ROLE_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY,
);

const sideEffectErrors = [];
if (trim(process.env.FAIL_IF_RESEND_CONFIGURED) === "1" && trim(process.env.RESEND_API_KEY)) {
  sideEffectErrors.push(
    "RESEND_API_KEY is set in this env file — unset it for staging Preview to avoid production email sends.",
  );
}
if (trim(process.env.FAIL_IF_CRON_SECRET_CONFIGURED) === "1" && trim(process.env.CRON_SECRET)) {
  sideEffectErrors.push(
    "CRON_SECRET is set — use a staging-only secret or unset on Preview so production cron cannot authorize staging.",
  );
}
if (
  trim(process.env.FAIL_IF_ADMIN_NOTIFICATION_EMAIL) === "1" &&
  trim(process.env.ADMIN_NOTIFICATION_EMAIL)
) {
  sideEffectErrors.push(
    "ADMIN_NOTIFICATION_EMAIL is set — unset on staging Preview to avoid production admin alerts.",
  );
}
if (sideEffectErrors.length) {
  for (const e of sideEffectErrors) console.error(`FAIL  ${e}`);
  process.exit(1);
}

const migrations = listMigrations();
console.log(`\n--- Local migrations (${migrations.length}) ---`);
console.log(migrations[0]);
console.log("...");
console.log(migrations[migrations.length - 1]);

console.log("\n--- Auth health (anon key) ---");
const health = await fetch(`${url.replace(/\/+$/, "")}/auth/v1/health`, {
  headers: { apikey: anon },
});
const healthBody = await health.text();
if (!health.ok) {
  console.error(`FAIL  Auth health HTTP ${health.status}: ${healthBody}`);
  console.error("      Anon/publishable key is incompatible with STAGING_SUPABASE_URL.");
  process.exit(1);
}
console.log("OK    Auth accepts staging anon/publishable key");

console.log("\n--- Service role probe (public schema) ---");
const admin = createClient(url, service, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const probes = [
  "user_profiles",
  "profiles",
  "membership_requests",
  "workspaces",
  "scheduled_reminders",
];

const missing = [];
const present = [];
for (const table of probes) {
  const { error } = await admin.from(table).select("*").limit(1);
  if (!error) {
    present.push(table);
    continue;
  }
  const msg = (error.message || "").toLowerCase();
  if (
    msg.includes("does not exist") ||
    msg.includes("could not find the table") ||
    error.code === "42P01" ||
    error.code === "PGRST205"
  ) {
    missing.push(table);
    continue;
  }
  // Permission / empty RLS still means table exists
  if (error.code === "42501" || msg.includes("permission") || msg.includes("row-level security")) {
    present.push(`${table} (exists; RLS/permission)`);
    continue;
  }
  console.error(`FAIL  Unexpected error probing ${table}: ${error.message} (${error.code || "?"})`);
  process.exit(1);
}

console.log(`Present: ${present.length ? present.join(", ") : "(none of the probe tables)"}`);
console.log(`Missing: ${missing.length ? missing.join(", ") : "(none)"}`);

if (missing.includes("user_profiles")) {
  console.log(
    "\nNOTE  public.user_profiles is missing — expected for empty staging. Auth/passkey/TOTP still work; hub profile/membership soft-fail until schema push.",
  );
}

console.log("\n--- Side-effect isolation (advisory) ---");
console.log(
  `RESEND_API_KEY: ${trim(process.env.RESEND_API_KEY) ? "SET (unset on Preview recommended)" : "unset"}`,
);
console.log(
  `ADMIN_NOTIFICATION_EMAIL: ${trim(process.env.ADMIN_NOTIFICATION_EMAIL) ? "SET (unset on Preview recommended)" : "unset"}`,
);
console.log(
  `CRON_SECRET: ${trim(process.env.CRON_SECRET) ? "SET (must differ from Production)" : "unset"}`,
);
console.log(
  "Vercel Cron Jobs run on Production deployments only; Preview still must not share Production CRON_SECRET if manually invoked.",
);

console.log("\nREADY  Isolation + API key checks passed. No migrations were applied.");
console.log("NEXT   Review docs/auth/passkeys-staging-schema.md then run:");
console.log(
  "       FIRE_NEPAL_DB_TARGET=staging CONFIRM_STAGING_SCHEMA_PUSH=I_UNDERSTAND_STAGING_ONLY node scripts/push-staging-schema.mjs",
);
process.exit(0);
