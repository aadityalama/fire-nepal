/**
 * Supabase CLI v3 helpers for staging schema scripts.
 * Uses `--remote=<postgres-url>` (CLI v3) instead of deprecated `--db-url`.
 * Never logs connection strings or passwords.
 */

import { spawnSync } from "node:child_process";

/** Pin CLI for staging scripts so MacBook/CI match (npx @latest resolved to 3.5.0). */
export const STAGING_SUPABASE_CLI_SPEC = "supabase@3.5.0";

/**
 * Redact postgres URLs and common secret-looking tokens from CLI output.
 * @param {string} text
 */
export function redactSecrets(text) {
  if (!text) return "";
  let out = String(text);
  // postgres://user:password@host → postgres://user:***@host
  out = out.replace(
    /(postgres(?:ql)?:\/\/[^:/\s]+:)([^@/\s]+)(@)/gi,
    "$1***$3",
  );
  // standalone password=... query params
  out = out.replace(/([?&]password=)[^&\s]+/gi, "$1***");
  // service_role / long JWTs accidentally echoed
  out = out.replace(/\beyJ[a-zA-Z0-9_-]{20,}\.[a-zA-Z0-9_-]+\.[a-zA-Z0-9_-]+\b/g, "[redacted-jwt]");
  return out;
}

/**
 * Build `supabase db push` argv for a remote Postgres URL (staging).
 * @param {{ dbUrl: string, dryRun?: boolean, yes?: boolean }} opts
 */
export function buildDbPushArgs(opts) {
  const dbUrl = (opts.dbUrl || "").trim();
  if (!dbUrl) throw new Error("dbUrl is required");
  if (!/^postgres(ql)?:\/\//i.test(dbUrl)) {
    throw new Error("dbUrl must be a postgres:// or postgresql:// URL");
  }
  const args = ["--yes", STAGING_SUPABASE_CLI_SPEC, "db", "push", `--remote=${dbUrl}`];
  if (opts.dryRun) args.push("--dry-run");
  if (opts.yes !== false) args.push("--yes");
  return args;
}

/**
 * Build `supabase migration list` argv for a remote Postgres URL.
 * @param {{ dbUrl: string }} opts
 */
export function buildMigrationListArgs(opts) {
  const dbUrl = (opts.dbUrl || "").trim();
  if (!dbUrl) throw new Error("dbUrl is required");
  if (!/^postgres(ql)?:\/\//i.test(dbUrl)) {
    throw new Error("dbUrl must be a postgres:// or postgresql:// URL");
  }
  return ["--yes", STAGING_SUPABASE_CLI_SPEC, "migration", "list", `--remote=${dbUrl}`];
}

/**
 * Run npx supabase with argv. Captures output so secrets can be redacted on failure.
 * @param {string[]} args npx args including package spec
 * @param {{ cwd: string, env?: NodeJS.ProcessEnv, inheritOnSuccess?: boolean }} opts
 */
export function runNpxSupabase(args, opts) {
  const env = {
    ...(opts.env || process.env),
    SUPABASE_CLI_DISABLE_TELEMETRY: "1",
    DO_NOT_TRACK: "1",
  };
  // Prefer capturing output so we can redact before printing on failure.
  const result = spawnSync("npx", args, {
    cwd: opts.cwd,
    env,
    encoding: "utf8",
  });
  const stdout = redactSecrets(result.stdout || "");
  const stderr = redactSecrets(result.stderr || "");
  if (result.status === 0) {
    if (stdout) process.stdout.write(stdout);
    if (stderr) process.stderr.write(stderr);
  } else {
    if (stdout) process.stdout.write(stdout);
    if (stderr) process.stderr.write(stderr);
  }
  return {
    status: result.status ?? 1,
    signal: result.signal,
    stdout,
    stderr,
    error: result.error,
  };
}

/** True when argv uses CLI v3 remote targeting (not deprecated --db-url). */
export function usesRemoteDbUrlFlag(args) {
  return args.some((a) => typeof a === "string" && a.startsWith("--remote="));
}

/** True when argv still uses deprecated --db-url. */
export function usesDeprecatedDbUrlFlag(args) {
  return args.some((a) => a === "--db-url" || (typeof a === "string" && a.startsWith("--db-url=")));
}
