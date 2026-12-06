/**
 * Safety guards for staging-only database operations.
 * Refuses to proceed unless the target is explicitly labeled staging and does not
 * match a declared production Supabase project ref / URL.
 */
import { createHash } from "node:crypto";

function trim(v) {
  return typeof v === "string" ? v.trim() : "";
}

export function parseSupabaseProjectRef(urlOrHost) {
  const raw = trim(urlOrHost);
  if (!raw) return null;
  try {
    const u = raw.includes("://") ? new URL(raw) : new URL(`https://${raw}`);
    const host = u.hostname.toLowerCase();
    // https://<ref>.supabase.co
    const m = host.match(/^([a-z0-9]+)\.supabase\.co$/i);
    if (m) return m[1].toLowerCase();
    // db.<ref>.supabase.co
    const m2 = host.match(/^db\.([a-z0-9]+)\.supabase\.co$/i);
    if (m2) return m2[1].toLowerCase();
    return null;
  } catch {
    return null;
  }
}

export function parseDbUrlHost(dbUrl) {
  const raw = trim(dbUrl);
  if (!raw) return null;
  try {
    const u = new URL(raw);
    return u.hostname.toLowerCase();
  } catch {
    return null;
  }
}

export function fingerprintSecret(value) {
  const v = trim(value);
  if (!v) return null;
  return createHash("sha256").update(v).digest("hex").slice(0, 12);
}

/**
 * @param {NodeJS.ProcessEnv} env
 * @param {{ requireConfirmPush?: boolean }} [opts]
 */
export function assertStagingTarget(env = process.env, opts = {}) {
  const errors = [];
  const warnings = [];

  const target = trim(env.FIRE_NEPAL_DB_TARGET).toLowerCase();
  if (target !== "staging") {
    errors.push(
      'FIRE_NEPAL_DB_TARGET must be exactly "staging" (refuses production / unset).',
    );
  }

  const stagingUrl = trim(env.STAGING_SUPABASE_URL || env.NEXT_PUBLIC_SUPABASE_URL);
  const stagingAnon = trim(env.STAGING_SUPABASE_ANON_KEY || env.NEXT_PUBLIC_SUPABASE_ANON_KEY);
  const stagingService = trim(env.STAGING_SUPABASE_SERVICE_ROLE_KEY || env.SUPABASE_SERVICE_ROLE_KEY);
  const stagingDbUrl = trim(env.STAGING_SUPABASE_DB_URL || env.SUPABASE_DB_URL);
  const stagingRef = trim(env.STAGING_SUPABASE_PROJECT_REF).toLowerCase();
  /** Known production project ref (public identifier, not a secret). */
  const DEFAULT_PRODUCTION_REF = "mnxxcewvgnohsavojdzu";
  const productionRef = (
    trim(env.FIRE_NEPAL_PRODUCTION_SUPABASE_REF) || DEFAULT_PRODUCTION_REF
  ).toLowerCase();
  const productionUrl = trim(env.FIRE_NEPAL_PRODUCTION_SUPABASE_URL);

  if (!stagingUrl) errors.push("STAGING_SUPABASE_URL (or NEXT_PUBLIC_SUPABASE_URL) is required.");
  if (!stagingAnon) errors.push("STAGING_SUPABASE_ANON_KEY (or NEXT_PUBLIC_SUPABASE_ANON_KEY) is required.");
  if (!stagingService) {
    errors.push("STAGING_SUPABASE_SERVICE_ROLE_KEY (or SUPABASE_SERVICE_ROLE_KEY) is required.");
  }
  if (!stagingDbUrl) errors.push("STAGING_SUPABASE_DB_URL (or SUPABASE_DB_URL) is required for schema push.");
  if (!stagingRef) {
    errors.push(
      "STAGING_SUPABASE_PROJECT_REF is required (Dashboard → Project Settings → General → Reference ID).",
    );
  }
  // productionRef always has a default blocklist value.

  const urlRef = parseSupabaseProjectRef(stagingUrl);
  const dbHost = parseDbUrlHost(stagingDbUrl);
  const dbRef = dbHost ? parseSupabaseProjectRef(dbHost) : null;

  if (stagingRef && urlRef && stagingRef !== urlRef) {
    errors.push(
      `STAGING_SUPABASE_PROJECT_REF (${stagingRef}) does not match STAGING_SUPABASE_URL host ref (${urlRef}).`,
    );
  }
  if (stagingRef && dbRef && stagingRef !== dbRef) {
    errors.push(
      `STAGING_SUPABASE_PROJECT_REF (${stagingRef}) does not match STAGING_SUPABASE_DB_URL host ref (${dbRef}).`,
    );
  }
  if (dbHost && !dbHost.includes("supabase") && !dbHost.includes("pooler")) {
    warnings.push(`DB host looks unusual for Supabase: ${dbHost}`);
  }

  const prodRef = productionRef || parseSupabaseProjectRef(productionUrl);
  if (prodRef && stagingRef && prodRef === stagingRef) {
    errors.push(
      "Staging project ref equals FIRE_NEPAL_PRODUCTION_SUPABASE_REF — refusing (would target production).",
    );
  }
  if (prodRef && urlRef && prodRef === urlRef) {
    errors.push("STAGING_SUPABASE_URL resolves to the production project ref — refusing.");
  }
  if (prodRef && dbRef && prodRef === dbRef) {
    errors.push("STAGING_SUPABASE_DB_URL resolves to the production project ref — refusing.");
  }

  // Side-channel: if both production and staging service keys are provided, they must differ.
  const prodService = trim(env.FIRE_NEPAL_PRODUCTION_SERVICE_ROLE_KEY);
  if (prodService && stagingService && prodService === stagingService) {
    errors.push("Staging service-role key equals FIRE_NEPAL_PRODUCTION_SERVICE_ROLE_KEY — refusing.");
  }

  if (opts.requireConfirmPush) {
    const confirm = trim(env.CONFIRM_STAGING_SCHEMA_PUSH);
    if (confirm !== "I_UNDERSTAND_STAGING_ONLY") {
      errors.push(
        'CONFIRM_STAGING_SCHEMA_PUSH must be exactly I_UNDERSTAND_STAGING_ONLY before applying migrations.',
      );
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    warnings,
    staging: {
      url: stagingUrl,
      projectRef: stagingRef || urlRef,
      dbHost,
      anonFingerprint: fingerprintSecret(stagingAnon),
      serviceFingerprint: fingerprintSecret(stagingService),
      dbUrlFingerprint: fingerprintSecret(stagingDbUrl),
    },
    productionRef: prodRef || null,
  };
}

export function printAssertResult(result) {
  for (const w of result.warnings) console.warn(`WARN  ${w}`);
  if (!result.ok) {
    for (const e of result.errors) console.error(`FAIL  ${e}`);
    return;
  }
  console.log("OK    Staging target guards passed");
  console.log(`      projectRef: ${result.staging.projectRef}`);
  console.log(`      url: ${result.staging.url}`);
  console.log(`      dbHost: ${result.staging.dbHost}`);
  console.log(`      anonFingerprint: ${result.staging.anonFingerprint}`);
  console.log(`      serviceFingerprint: ${result.staging.serviceFingerprint}`);
  console.log(`      dbUrlFingerprint: ${result.staging.dbUrlFingerprint}`);
  if (result.productionRef) console.log(`      blockedProductionRef: ${result.productionRef}`);
}
