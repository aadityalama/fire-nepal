/**
 * Passkey staging side-effect isolation (PR #121).
 *
 * Blocks outbound Resend + cron ONLY for the dedicated Passkey staging Preview
 * (`cursor/passkey-auth-d5f1` / explicit isolation flag / declared staging project).
 *
 * Never blocks:
 * - Vercel Production (`VERCEL_ENV=production`)
 * - Deployments wired to the production Supabase project ref
 * - Other Preview branches (different `VERCEL_GIT_COMMIT_REF`)
 */

export const FIRE_NEPAL_DEFAULT_PRODUCTION_SUPABASE_REF = "mnxxcewvgnohsavojdzu";
export const FIRE_PASSKEY_STAGING_DEFAULT_GIT_REF = "cursor/passkey-auth-d5f1";

export type EnvLike = Record<string, string | undefined>;

function trim(v: string | undefined | null): string {
  return typeof v === "string" ? v.trim() : "";
}

function isTruthyFlag(v: string | undefined | null): boolean {
  const t = trim(v).toLowerCase();
  return t === "1" || t === "true" || t === "yes" || t === "on" || t === "block";
}

function isExplicitAllow(v: string | undefined | null): boolean {
  const t = trim(v).toLowerCase();
  return t === "0" || t === "false" || t === "off" || t === "allow";
}

/** Public project ref from a Supabase API or DB host URL (not a secret). */
export function parseSupabaseProjectRef(urlOrHost: string | undefined | null): string | null {
  const raw = trim(urlOrHost);
  if (!raw) return null;
  try {
    const u = raw.includes("://") ? new URL(raw) : new URL(`https://${raw}`);
    const host = u.hostname.toLowerCase();
    const m = host.match(/^([a-z0-9]+)\.supabase\.co$/i);
    if (m) return m[1]!.toLowerCase();
    const m2 = host.match(/^db\.([a-z0-9]+)\.supabase\.co$/i);
    if (m2) return m2[1]!.toLowerCase();
    return null;
  } catch {
    return null;
  }
}

export function resolveProductionSupabaseRef(env: EnvLike = process.env): string {
  return (trim(env.FIRE_NEPAL_PRODUCTION_SUPABASE_REF) || FIRE_NEPAL_DEFAULT_PRODUCTION_SUPABASE_REF).toLowerCase();
}

export function resolvePasskeyStagingGitRef(env: EnvLike = process.env): string {
  return trim(env.FIRE_PASSKEY_STAGING_GIT_REF) || FIRE_PASSKEY_STAGING_DEFAULT_GIT_REF;
}

export type PasskeyStagingIsolationReason =
  | "not_blocked"
  | "explicit_allow"
  | "vercel_production"
  | "production_supabase_url"
  | "explicit_isolation_flag"
  | "staging_supabase_ref_match"
  | "passkey_staging_git_ref";

export type PasskeyStagingIsolationResult = {
  blocked: boolean;
  reason: PasskeyStagingIsolationReason;
};

/**
 * Fail-closed for the dedicated Passkey staging environment only.
 * Callers use this before Resend sends and before cron handlers run.
 */
export function evaluatePasskeyStagingSideEffects(env: EnvLike = process.env): PasskeyStagingIsolationResult {
  if (trim(env.VERCEL_ENV).toLowerCase() === "production") {
    return { blocked: false, reason: "vercel_production" };
  }

  const prodRef = resolveProductionSupabaseRef(env);
  const urlRef = parseSupabaseProjectRef(env.NEXT_PUBLIC_SUPABASE_URL);
  if (urlRef && prodRef && urlRef === prodRef) {
    return { blocked: false, reason: "production_supabase_url" };
  }

  const isolation = env.FIRE_PASSKEY_STAGING_ISOLATION;
  if (isExplicitAllow(isolation)) {
    return { blocked: false, reason: "explicit_allow" };
  }
  if (isTruthyFlag(isolation)) {
    return { blocked: true, reason: "explicit_isolation_flag" };
  }

  const stagingRef = (
    trim(env.FIRE_NEPAL_STAGING_SUPABASE_REF) || trim(env.STAGING_SUPABASE_PROJECT_REF)
  ).toLowerCase();
  if (stagingRef && urlRef && stagingRef === urlRef && stagingRef !== prodRef) {
    return { blocked: true, reason: "staging_supabase_ref_match" };
  }

  const stagingGitRef = resolvePasskeyStagingGitRef(env);
  const commitRef = trim(env.VERCEL_GIT_COMMIT_REF);
  if (stagingGitRef && commitRef && commitRef === stagingGitRef) {
    return { blocked: true, reason: "passkey_staging_git_ref" };
  }

  return { blocked: false, reason: "not_blocked" };
}

export function isPasskeyStagingSideEffectsBlocked(env: EnvLike = process.env): boolean {
  return evaluatePasskeyStagingSideEffects(env).blocked;
}
