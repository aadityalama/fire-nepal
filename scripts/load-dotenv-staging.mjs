/**
 * Load staging credentials from `.env.staging.local` only.
 * Never reads or writes `.env.local` (production/dev machine file).
 */
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { getRepoRoot } from "./load-dotenv-local.mjs";

export function getStagingEnvPath() {
  return join(getRepoRoot(), ".env.staging.local");
}

/**
 * Parse `.env.staging.local` into process.env.
 * Fills missing keys; also replaces empty values.
 * Does not touch `.env.local`.
 */
export function loadDotEnvStaging() {
  const envPath = getStagingEnvPath();
  if (!existsSync(envPath)) {
    return { path: envPath, loaded: false };
  }
  const text = readFileSync(envPath, "utf8");
  for (const line of text.split("\n")) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;
    const eq = trimmed.indexOf("=");
    if (eq <= 0) continue;
    const key = trimmed.slice(0, eq).trim();
    let val = trimmed.slice(eq + 1).trim();
    if (
      (val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'"))
    ) {
      val = val.slice(1, -1);
    }
    const cur = process.env[key];
    const curEmpty = cur === undefined || cur === null || String(cur).trim() === "";
    if (val || !(key in process.env) || curEmpty) process.env[key] = val;
  }
  return { path: envPath, loaded: true };
}
