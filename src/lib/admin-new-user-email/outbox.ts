import type { SupabaseClient, User } from "@supabase/supabase-js";
import { after } from "next/server";
import { fetchCommunityGrowthStats } from "@/lib/admin-new-user-email/community-stats";
import {
  adminMemberDetailsUrl,
  adminPanelUrl,
  buildAdminNewUserEmail,
  formatRegistrationDate,
  formatRegistrationTimeWithTz,
  resolveAdminNewUserLogoUrl,
} from "@/lib/admin-new-user-email/email-templates";
import { resolveAdminNotificationDelivery } from "@/lib/admin-new-user-email/env";
import { getSiteOrigin } from "@/lib/brand/site-seo";
import { planTypeLabel, type PlanType } from "@/lib/membership-profile-status";
import { deriveCanonicalMembership, parseMembershipPlan } from "@/lib/membership/canonical";
import { isResendApiKeyConfigured, resolveResendFromAddress, sendEmailViaResend } from "@/lib/resend-api";
import type { Database } from "@/types/supabase-database";

const LOG_PREFIX = "[FIRE Nepal admin-notify]";
const MAX_ATTEMPTS_DEFAULT = 5;
const RETRY_BASE_MS = 60_000;

type ServiceSb = SupabaseClient<Database>;

type OutboxRow = Database["public"]["Tables"]["admin_new_user_emails"]["Row"];

/** Process-local guards (cross-instance durability comes from the DB unique user_id index). */
const inflightUserIds = new Set<string>();

function redactEmailLikeSubstrings(s: string): string {
  return s.replace(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi, "[redacted]");
}

function safeLogDetail(s: string, maxLen: number): string {
  return redactEmailLikeSubstrings(s).slice(0, maxLen);
}

function isUniqueViolation(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === "23505") return true;
  const msg = err.message ?? "";
  return msg.includes("duplicate") || msg.includes("unique");
}

function isMissingRelation(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === "42P01" || err.code === "PGRST205") return true;
  const msg = (err.message ?? "").toLowerCase();
  return msg.includes("does not exist") || msg.includes("could not find the table");
}

function isOutboxSchemaUnavailable(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (isMissingRelation(err)) return true;
  if (err.code === "42703") return true; // undefined column (pre-outbox migration)
  const msg = (err.message ?? "").toLowerCase();
  return (
    msg.includes("idempotency_key") ||
    msg.includes("attempt_count") ||
    msg.includes("next_retry_at") ||
    msg.includes("delivery_status") ||
    (msg.includes("column") && msg.includes("does not exist"))
  );
}

export function adminNewUserIdempotencyKey(userId: string): string {
  return `admin-new-user:${userId.trim()}`;
}

/**
 * Runs work after the response is sent (Next.js `after`). Falls back to fire-and-forget
 * if `after` is unavailable. Never throws to the caller.
 */
export function scheduleAdminNotification(work: () => Promise<void>): void {
  const run = () =>
    work().catch((e) => {
      const raw = e instanceof Error ? e.stack ?? e.message : String(e);
      console.error(LOG_PREFIX, "background task failed:", safeLogDetail(raw, 800));
    });

  try {
    after(run);
  } catch {
    void run();
  }
}

export function detectRegistrationMethod(user: User | null | undefined, fallback?: string | null): string {
  if (fallback?.trim()) return fallback.trim();
  const identities = Array.isArray(user?.identities) ? user!.identities : [];
  const providers = identities
    .map((i) => (typeof i?.provider === "string" ? i.provider.trim().toLowerCase() : ""))
    .filter(Boolean);
  if (providers.includes("email")) return "Email / Password";
  if (providers.includes("google")) return "Google";
  if (providers.includes("apple")) return "Apple";
  if (providers.includes("github")) return "GitHub";
  if (providers.length === 1) {
    const p = providers[0]!;
    return p.charAt(0).toUpperCase() + p.slice(1);
  }
  if (providers.length > 1) return providers.map((p) => p.charAt(0).toUpperCase() + p.slice(1)).join(" + ");
  return "Email / Password";
}

export function emailVerificationLabel(user: User | null | undefined, legacyVerified?: boolean): string {
  if (typeof legacyVerified === "boolean") return legacyVerified ? "Verified" : "Pending verification";
  if (!user) return "—";
  return user.email_confirmed_at ? "Verified" : "Pending verification";
}

async function loadProfileForNotify(
  admin: ServiceSb,
  userId: string,
): Promise<{
  fullName: string;
  fireNepalId: string | null;
  planLabel: string;
  createdAt: string | null;
} | null> {
  const selectFull =
    "id, full_name, display_name, fire_nepal_id, created_at, membership_plan, membership_start, membership_expiry, membership_suspended_at, membership_archived_at";
  const selectBase =
    "id, full_name, display_name, fire_nepal_id, created_at, membership_plan, membership_start, membership_expiry";

  let row: Record<string, unknown> | null = null;
  const full = await admin.from("user_profiles").select(selectFull).eq("id", userId).maybeSingle();
  if (!full.error) {
    row = (full.data as Record<string, unknown> | null) ?? null;
  } else {
    const base = await admin.from("user_profiles").select(selectBase).eq("id", userId).maybeSingle();
    if (base.error) {
      console.error(
        LOG_PREFIX,
        JSON.stringify({
          event: "profile_lookup_failed",
          userId,
          message: safeLogDetail(base.error.message, 400),
        }),
      );
      return null;
    }
    row = (base.data as Record<string, unknown> | null) ?? null;
  }

  if (!row) return null;

  const fullName =
    (typeof row.full_name === "string" && row.full_name.trim()) ||
    (typeof row.display_name === "string" && row.display_name.trim()) ||
    "";
  const fireNepalId =
    typeof row.fire_nepal_id === "string" && row.fire_nepal_id.trim() ? row.fire_nepal_id.trim() : null;
  const createdAt = typeof row.created_at === "string" ? row.created_at : null;

  const planRaw = parseMembershipPlan(row.membership_plan) ?? "free";
  const canonical = deriveCanonicalMembership(
    {
      id: userId,
      membership_plan: planRaw,
      membership_start: (row.membership_start as string | null) ?? null,
      membership_expiry: (row.membership_expiry as string | null) ?? null,
      membership_suspended_at: (row.membership_suspended_at as string | null | undefined) ?? null,
      membership_archived_at: (row.membership_archived_at as string | null | undefined) ?? null,
    },
    userId,
  );
  // Display current membership plan; for brand-new signups this is Free.
  const planLabel = planTypeLabel(canonical.plan as PlanType);

  return { fullName, fireNepalId, planLabel, createdAt };
}

function nextRetryIso(attemptCount: number): string {
  const delay = Math.min(RETRY_BASE_MS * 2 ** Math.max(0, attemptCount - 1), 60 * 60 * 1000);
  return new Date(Date.now() + delay).toISOString();
}

/**
 * Inserts a pending outbox row (idempotent per user_id). Returns the row id when claimed/created.
 * Never throws.
 */
export async function enqueueAdminNewUserNotification(params: {
  admin: ServiceSb;
  userId: string;
  email: string;
  fireNepalId: string | null;
  registrationMethod: string;
}): Promise<{ ok: boolean; rowId?: string; skipped?: boolean; reason?: string }> {
  const userId = params.userId.trim();
  const email = params.email.trim().toLowerCase();
  const idempotencyKey = adminNewUserIdempotencyKey(userId);

  try {
    const existing = await params.admin
      .from("admin_new_user_emails")
      .select("id, delivery_status, attempt_count, max_attempts")
      .eq("user_id", userId)
      .maybeSingle();

    if (existing.error) {
      if (isOutboxSchemaUnavailable(existing.error)) {
        return { ok: false, reason: "outbox_unavailable" };
      }
      console.error(
        LOG_PREFIX,
        JSON.stringify({
          event: "outbox_lookup_failed",
          userId,
          message: safeLogDetail(existing.error.message, 400),
        }),
      );
    }

    if (existing.data?.id) {
      if (existing.data.delivery_status === "sent") {
        return { ok: true, skipped: true, reason: "already_sent", rowId: existing.data.id };
      }
      if (existing.data.delivery_status === "skipped") {
        return { ok: true, skipped: true, reason: "already_skipped", rowId: existing.data.id };
      }
      return { ok: true, rowId: existing.data.id };
    }

    const insertPayload = {
      user_id: userId,
      email,
      delivery_status: "pending" as const,
      subject: null,
      provider_message: null,
      resend_id: null,
      idempotency_key: idempotencyKey,
      attempt_count: 0,
      max_attempts: MAX_ATTEMPTS_DEFAULT,
      next_retry_at: new Date().toISOString(),
      fire_nepal_id: params.fireNepalId,
      registration_method: params.registrationMethod,
    };

    const { data, error } = await params.admin
      .from("admin_new_user_emails")
      .insert(insertPayload)
      .select("id")
      .maybeSingle();

    if (!error && data?.id) {
      console.info(LOG_PREFIX, JSON.stringify({ event: "outbox_enqueued", userId, rowId: data.id }));
      return { ok: true, rowId: data.id };
    }

    if (error && isUniqueViolation(error)) {
      const again = await params.admin
        .from("admin_new_user_emails")
        .select("id, delivery_status")
        .eq("user_id", userId)
        .maybeSingle();
      if (again.data?.delivery_status === "sent") {
        return { ok: true, skipped: true, reason: "already_sent", rowId: again.data.id };
      }
      return { ok: true, skipped: true, reason: "already_enqueued", rowId: again.data?.id };
    }

    if (error && isOutboxSchemaUnavailable(error)) {
      return { ok: false, reason: "outbox_unavailable" };
    }

    if (error) {
      console.error(
        LOG_PREFIX,
        JSON.stringify({
          event: "outbox_enqueue_failed",
          userId,
          message: safeLogDetail(error.message, 400),
        }),
      );
      return { ok: false, reason: "enqueue_failed" };
    }

    return { ok: false, reason: "enqueue_failed" };
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    console.error(
      LOG_PREFIX,
      JSON.stringify({ event: "outbox_enqueue_exception", userId, message: safeLogDetail(msg, 400) }),
    );
    return { ok: false, reason: "exception" };
  }
}

async function markOutbox(
  admin: ServiceSb,
  rowId: string,
  patch: {
    delivery_status: OutboxRow["delivery_status"];
    subject?: string | null;
    provider_message?: string | null;
    resend_id?: string | null;
    fire_nepal_id?: string | null;
    registration_method?: string | null;
    next_retry_at?: string | null;
    attempt_count?: number;
  },
): Promise<void> {
  const { error } = await admin
    .from("admin_new_user_emails")
    .update({ ...patch, updated_at: new Date().toISOString(), sent_at: new Date().toISOString() })
    .eq("id", rowId);
  if (error) {
    console.error(
      LOG_PREFIX,
      JSON.stringify({
        event: "outbox_update_failed",
        rowId,
        message: safeLogDetail(error.message, 400),
      }),
    );
  }
}

/**
 * Processes one outbox row: loads trusted profile data, builds email, sends via Resend (or mock).
 * Idempotent; never throws.
 */
export async function processAdminNewUserOutboxRow(params: {
  admin: ServiceSb;
  rowId: string;
  /** Optional auth user already loaded by the caller. */
  authUser?: User | null;
  legacyVerified?: boolean;
  legacyName?: string;
}): Promise<{ ok: boolean; skipped?: boolean; reason?: string }> {
  const { admin, rowId } = params;

  const { data: row, error } = await admin.from("admin_new_user_emails").select("*").eq("id", rowId).maybeSingle();
  if (error || !row) {
    return { ok: false, reason: "row_not_found" };
  }

  if (row.delivery_status === "sent") {
    return { ok: true, skipped: true, reason: "already_sent" };
  }
  if (row.delivery_status === "skipped") {
    return { ok: true, skipped: true, reason: "already_skipped" };
  }

  const userId = row.user_id;
  if (inflightUserIds.has(userId)) {
    return { ok: true, skipped: true, reason: "inflight" };
  }
  inflightUserIds.add(userId);

  try {
    if (row.attempt_count >= row.max_attempts) {
      await markOutbox(admin, rowId, {
        delivery_status: "failed",
        provider_message: "max_attempts_exhausted",
        next_retry_at: null,
      });
      return { ok: false, reason: "max_attempts" };
    }

    // Claim attempt (optimistic concurrency via attempt_count match).
    const nextAttempt = row.attempt_count + 1;
    const claim = await admin
      .from("admin_new_user_emails")
      .update({
        attempt_count: nextAttempt,
        last_attempt_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
      })
      .eq("id", rowId)
      .eq("attempt_count", row.attempt_count)
      .in("delivery_status", ["pending", "failed"])
      .select("id")
      .maybeSingle();

    if (claim.error || !claim.data?.id) {
      return { ok: true, skipped: true, reason: "claim_lost" };
    }

    let authUser = params.authUser ?? null;
    if (!authUser) {
      try {
        const { data } = await admin.auth.admin.getUserById(userId);
        authUser = data?.user ?? null;
      } catch {
        authUser = null;
      }
    }

    const profile = await loadProfileForNotify(admin, userId);
    const fireNepalId = profile?.fireNepalId ?? row.fire_nepal_id ?? null;

    // Wait until FIRE Nepal ID is persisted before treating as a successful registration notify.
    if (!fireNepalId) {
      await markOutbox(admin, rowId, {
        delivery_status: "pending",
        provider_message: "awaiting_fire_nepal_id",
        next_retry_at: nextRetryIso(nextAttempt),
        attempt_count: nextAttempt,
      });
      console.info(LOG_PREFIX, JSON.stringify({ event: "defer_missing_fire_nepal_id", userId, rowId }));
      return { ok: false, reason: "awaiting_fire_nepal_id" };
    }

    const delivery = resolveAdminNotificationDelivery();
    if (delivery.mode === "skip") {
      await markOutbox(admin, rowId, {
        delivery_status: "skipped",
        provider_message: delivery.reason,
        fire_nepal_id: fireNepalId,
        next_retry_at: null,
      });
      return { ok: true, skipped: true, reason: delivery.reason };
    }

    const meta = (authUser?.user_metadata ?? {}) as Record<string, unknown>;
    const metaName =
      (typeof meta.name === "string" && meta.name.trim()) ||
      (typeof meta.full_name === "string" && meta.full_name.trim()) ||
      "";
    const fullName = profile?.fullName || params.legacyName?.trim() || metaName || "";
    const email = (authUser?.email ?? row.email).trim().toLowerCase();
    const registeredAtIso = authUser?.created_at ?? profile?.createdAt ?? new Date().toISOString();
    const registrationMethod =
      row.registration_method?.trim() || detectRegistrationMethod(authUser);
    const verification = emailVerificationLabel(authUser, params.legacyVerified);
    const planLabel = profile?.planLabel ?? "Free";

    const siteOrigin = getSiteOrigin();
    const communityStats = await fetchCommunityGrowthStats(admin);
    const testDelivery = delivery.mode === "test" || delivery.mode === "mock";
    const tpl = buildAdminNewUserEmail({
      fullName,
      fireNepalId,
      email,
      membershipPlanLabel: planLabel,
      registrationDate: formatRegistrationDate(registeredAtIso),
      registrationTimeWithTz: formatRegistrationTimeWithTz(registeredAtIso),
      emailVerificationStatus: verification,
      registrationMethod,
      memberDetailsUrl: adminMemberDetailsUrl(userId, siteOrigin),
      adminDashboardUrl: adminPanelUrl(siteOrigin),
      logoUrl: resolveAdminNewUserLogoUrl(siteOrigin),
      communityStats,
      testDelivery,
    });

    const idempotencyKey = row.idempotency_key || adminNewUserIdempotencyKey(userId);

    if (delivery.mode === "mock") {
      await markOutbox(admin, rowId, {
        delivery_status: "sent",
        subject: tpl.subject,
        provider_message: `mock:${delivery.reason}`,
        resend_id: `mock_${userId.slice(0, 8)}`,
        fire_nepal_id: fireNepalId,
        registration_method: registrationMethod,
        next_retry_at: null,
      });
      console.info(
        LOG_PREFIX,
        JSON.stringify({
          event: "new_user_email_mocked",
          userId,
          reason: delivery.reason,
        }),
      );
      return { ok: true, skipped: true, reason: "mocked" };
    }

    if (!isResendApiKeyConfigured()) {
      await markOutbox(admin, rowId, {
        delivery_status: "failed",
        subject: tpl.subject,
        provider_message: "resend_not_configured",
        fire_nepal_id: fireNepalId,
        next_retry_at: nextRetryIso(nextAttempt),
      });
      return { ok: false, reason: "resend_not_configured" };
    }

    const r = await sendEmailViaResend({
      from: resolveResendFromAddress(),
      to: [delivery.to],
      subject: tpl.subject,
      html: tpl.html,
      text: tpl.text,
      idempotencyKey,
    });

    if (!r.ok) {
      const temporary = r.status === 0 || r.status === 429 || r.status >= 500;
      await markOutbox(admin, rowId, {
        delivery_status: "failed",
        subject: tpl.subject,
        provider_message: r.message.slice(0, 2000),
        fire_nepal_id: fireNepalId,
        registration_method: registrationMethod,
        next_retry_at: temporary ? nextRetryIso(nextAttempt) : null,
      });
      console.error(
        LOG_PREFIX,
        JSON.stringify({
          event: "new_user_email_failed",
          userId,
          status: r.status,
          message: safeLogDetail(r.message, 500),
        }),
      );
      return { ok: false, reason: "send_failed" };
    }

    await markOutbox(admin, rowId, {
      delivery_status: "sent",
      subject: tpl.subject,
      provider_message: delivery.mode === "test" ? "test_recipient" : null,
      resend_id: r.id ?? null,
      fire_nepal_id: fireNepalId,
      registration_method: registrationMethod,
      next_retry_at: null,
    });

    console.info(
      LOG_PREFIX,
      JSON.stringify({
        event: "new_user_email_sent",
        userId,
        status: r.status,
        resendId: r.id ?? null,
        deliveryMode: delivery.mode,
      }),
    );
    return { ok: true };
  } catch (e) {
    const raw = e instanceof Error ? e.stack ?? e.message : String(e);
    console.error(
      LOG_PREFIX,
      JSON.stringify({
        event: "new_user_email_failed",
        userId,
        message: safeLogDetail(raw, 500),
      }),
    );
    try {
      await markOutbox(admin, rowId, {
        delivery_status: "failed",
        provider_message: safeLogDetail(raw, 500),
        next_retry_at: nextRetryIso((row.attempt_count ?? 0) + 1),
      });
    } catch {
      /* ignore */
    }
    return { ok: false, reason: "exception" };
  } finally {
    inflightUserIds.delete(userId);
  }
}

/**
 * High-level entry: enqueue + process after FIRE Nepal ID exists.
 * Safe to call from signup paths; never throws; never blocks registration.
 */
export async function notifyAdminNewUserRegistration(params: {
  admin: ServiceSb | null | undefined;
  userId: string;
  email: string;
  authUser?: User | null;
  registrationMethod?: string;
  legacyVerified?: boolean;
  legacyName?: string;
}): Promise<{ ok: boolean; skipped?: boolean; reason?: string }> {
  const userId = params.userId.trim();
  if (!userId) return { ok: false, skipped: true, reason: "missing_user_id" };

  console.info(LOG_PREFIX, JSON.stringify({ event: "signup_detected", userId }));

  if (!params.admin) {
    console.info(LOG_PREFIX, JSON.stringify({ event: "skip_new_user", reason: "admin_client_missing", userId }));
    return { ok: false, skipped: true, reason: "admin_client_missing" };
  }

  const email = params.email.trim().toLowerCase();
  if (!email || !email.includes("@")) {
    console.info(LOG_PREFIX, JSON.stringify({ event: "skip_new_user", reason: "invalid_user_email", userId }));
    return { ok: false, skipped: true, reason: "invalid_user_email" };
  }

  const profile = await loadProfileForNotify(params.admin, userId);
  const method = params.registrationMethod ?? detectRegistrationMethod(params.authUser);

  // If profile/ID not ready yet, still enqueue pending so cron can finish delivery.
  const enqueued = await enqueueAdminNewUserNotification({
    admin: params.admin,
    userId,
    email,
    fireNepalId: profile?.fireNepalId ?? null,
    registrationMethod: method,
  });

  if (!enqueued.ok && enqueued.reason === "outbox_unavailable") {
    // Fallback when migration not applied: best-effort direct send without durable outbox.
    console.info(LOG_PREFIX, JSON.stringify({ event: "fallback_direct_send", userId }));
    return processDirectFallback(params);
  }

  if (enqueued.skipped && enqueued.reason === "already_sent") {
    return { ok: true, skipped: true, reason: "already_sent" };
  }

  if (!enqueued.rowId) {
    return { ok: false, reason: enqueued.reason ?? "enqueue_failed" };
  }

  return processAdminNewUserOutboxRow({
    admin: params.admin,
    rowId: enqueued.rowId,
    authUser: params.authUser,
    legacyVerified: params.legacyVerified,
    legacyName: params.legacyName ?? profile?.fullName,
  });
}

/** Legacy path when outbox table/columns are unavailable. Still never throws. */
async function processDirectFallback(params: {
  admin: ServiceSb | null | undefined;
  userId: string;
  email: string;
  authUser?: User | null;
  registrationMethod?: string;
  legacyVerified?: boolean;
  legacyName?: string;
}): Promise<{ ok: boolean; skipped?: boolean; reason?: string }> {
  if (!params.admin) return { ok: false, skipped: true, reason: "admin_client_missing" };
  const delivery = resolveAdminNotificationDelivery();
  if (delivery.mode === "skip") return { ok: true, skipped: true, reason: delivery.reason };
  if (delivery.mode === "mock") {
    console.info(LOG_PREFIX, JSON.stringify({ event: "new_user_email_mocked", userId: params.userId, reason: delivery.reason }));
    return { ok: true, skipped: true, reason: "mocked" };
  }
  if (!isResendApiKeyConfigured()) return { ok: false, skipped: true, reason: "resend_not_configured" };

  const profile = await loadProfileForNotify(params.admin, params.userId);
  if (!profile?.fireNepalId) {
    return { ok: false, reason: "awaiting_fire_nepal_id" };
  }

  const siteOrigin = getSiteOrigin();
  const communityStats = await fetchCommunityGrowthStats(params.admin);
  const registeredAtIso = params.authUser?.created_at ?? profile.createdAt ?? new Date().toISOString();
  const fullName = profile.fullName || params.legacyName?.trim() || "";
  const tpl = buildAdminNewUserEmail({
    fullName,
    fireNepalId: profile.fireNepalId,
    email: params.email.trim().toLowerCase(),
    membershipPlanLabel: profile.planLabel,
    registrationDate: formatRegistrationDate(registeredAtIso),
    registrationTimeWithTz: formatRegistrationTimeWithTz(registeredAtIso),
    emailVerificationStatus: emailVerificationLabel(params.authUser, params.legacyVerified),
    registrationMethod: params.registrationMethod ?? detectRegistrationMethod(params.authUser),
    memberDetailsUrl: adminMemberDetailsUrl(params.userId, siteOrigin),
    adminDashboardUrl: adminPanelUrl(siteOrigin),
    logoUrl: resolveAdminNewUserLogoUrl(siteOrigin),
    communityStats,
    testDelivery: delivery.mode === "test",
  });

  const r = await sendEmailViaResend({
    from: resolveResendFromAddress(),
    to: [delivery.to],
    subject: tpl.subject,
    html: tpl.html,
    text: tpl.text,
    idempotencyKey: adminNewUserIdempotencyKey(params.userId),
  });
  if (!r.ok) {
    console.error(
      LOG_PREFIX,
      JSON.stringify({
        event: "new_user_email_failed",
        userId: params.userId,
        status: r.status,
        message: safeLogDetail(r.message, 500),
      }),
    );
    return { ok: false, reason: "send_failed" };
  }
  console.info(
    LOG_PREFIX,
    JSON.stringify({ event: "new_user_email_sent", userId: params.userId, status: r.status, resendId: r.id ?? null }),
  );
  return { ok: true };
}

/**
 * Cron helper: process pending/failed outbox rows whose next_retry_at is due.
 */
export async function processAdminNewUserOutboxRetries(
  admin: ServiceSb,
  limit = 25,
): Promise<{ processed: number; sent: number; failed: number; skipped: number }> {
  const nowIso = new Date().toISOString();
  const { data, error } = await admin
    .from("admin_new_user_emails")
    .select("id")
    .in("delivery_status", ["pending", "failed"])
    .lte("next_retry_at", nowIso)
    .order("next_retry_at", { ascending: true })
    .limit(limit);

  if (error) {
    if (!isMissingRelation(error)) {
      console.error(
        LOG_PREFIX,
        JSON.stringify({ event: "retry_scan_failed", message: safeLogDetail(error.message, 400) }),
      );
    }
    return { processed: 0, sent: 0, failed: 0, skipped: 0 };
  }

  let sent = 0;
  let failed = 0;
  let skipped = 0;
  for (const row of data ?? []) {
    const result = await processAdminNewUserOutboxRow({ admin, rowId: row.id });
    if (result.ok && !result.skipped) sent += 1;
    else if (result.ok && result.skipped) skipped += 1;
    else failed += 1;
  }
  return { processed: (data ?? []).length, sent, failed, skipped };
}

/** Test-only: clear process-local inflight state. */
export function __resetAdminNewUserEmailDedupeForTests(): void {
  inflightUserIds.clear();
}
