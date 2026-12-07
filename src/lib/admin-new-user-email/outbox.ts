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
import {
  getRegistrationDeliveryDiagnostics,
  isAdminNotificationProductionEnv,
  isRealOrTestDeliveryMode,
  resolveAdminNotificationDelivery,
  resolveWelcomeNotificationDelivery,
} from "@/lib/admin-new-user-email/env";
import {
  AWAITING_EMAIL_VERIFICATION_RETRY_MS,
  AWAITING_FIRE_NEPAL_ID_RETRY_MS,
  FIRE_NEPAL_ID_READY_POLL_MS,
  FIRE_NEPAL_ID_READY_TIMEOUT_MS,
  registrationNotificationIdempotencyKey,
  type RegistrationNotificationType,
} from "@/lib/admin-new-user-email/notification-types";
import {
  buildUserWelcomeEmail,
  buildWelcomeFeatureCatalog,
  resolveWelcomeLogoUrl,
  welcomeAppUrl,
  WELCOME_EMAIL_ROUTES,
} from "@/lib/admin-new-user-email/welcome-email-templates";
import { getSiteOrigin } from "@/lib/brand/site-seo";
import { MEMBERSHIP_UI_BUCKET_LABEL, membershipUiBucket, planTypeLabel, type PlanType } from "@/lib/membership-profile-status";
import { deriveCanonicalMembership, parseMembershipPlan } from "@/lib/membership/canonical";
import { isResendApiKeyConfigured, resolveResendFromAddress, sendEmailViaResend } from "@/lib/resend-api";
import type { Database } from "@/types/supabase-database";

const LOG_PREFIX = "[FIRE Nepal registration-notify]";
const MAX_ATTEMPTS_DEFAULT = 5;
const RETRY_BASE_MS = 60_000;

type ServiceSb = SupabaseClient<Database>;
type OutboxRow = Database["public"]["Tables"]["admin_new_user_emails"]["Row"];

/** Process-local guards keyed by notification type + user id. */
const inflightKeys = new Set<string>();

function inflightKey(type: RegistrationNotificationType, userId: string): string {
  return `${type}:${userId}`;
}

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
  if (err.code === "42703") return true;
  const msg = (err.message ?? "").toLowerCase();
  return (
    msg.includes("idempotency_key") ||
    msg.includes("attempt_count") ||
    msg.includes("next_retry_at") ||
    msg.includes("notification_type") ||
    msg.includes("delivery_status") ||
    (msg.includes("column") && msg.includes("does not exist"))
  );
}

/** Preview mock markers — must never block later real/test Resend delivery. */
export function isMockOutboxDelivery(row: {
  provider_message?: string | null;
  resend_id?: string | null;
}): boolean {
  const msg = (row.provider_message ?? "").trim();
  const rid = (row.resend_id ?? "").trim();
  return msg.startsWith("mock:") || rid.startsWith("mock_");
}

/**
 * Preview test-inbox Resend acceptance (`provider_message=test_recipient`).
 * Must never permanently suppress Production admin/member delivery on a shared outbox.
 */
export function isPreviewTestOutboxDelivery(row: {
  provider_message?: string | null;
}): boolean {
  return (row.provider_message ?? "").trim() === "test_recipient";
}

function canReopenMockForRealDelivery(
  notificationType: RegistrationNotificationType,
  memberEmail: string,
): boolean {
  if (notificationType === "admin_new_member") {
    return isRealOrTestDeliveryMode(resolveAdminNotificationDelivery().mode);
  }
  return isRealOrTestDeliveryMode(resolveWelcomeNotificationDelivery(memberEmail).mode);
}

/**
 * Whether a terminal outbox row may be reopened for the current deployment's delivery mode.
 * - mock → reopen when real/test delivery is available
 * - Preview test_recipient → reopen only in Production (never suppress prod recipients)
 * - Production real sent → never reopen (duplicate protection)
 */
export function canReopenOutboxForCurrentDelivery(
  notificationType: RegistrationNotificationType,
  memberEmail: string,
  row: {
    delivery_status?: string | null;
    provider_message?: string | null;
    resend_id?: string | null;
  },
): boolean {
  const status = (row.delivery_status ?? "").trim();
  if (status !== "sent" && status !== "skipped") return false;

  if (isMockOutboxDelivery(row)) {
    return canReopenMockForRealDelivery(notificationType, memberEmail);
  }

  if (isPreviewTestOutboxDelivery(row) && isAdminNotificationProductionEnv()) {
    if (notificationType === "admin_new_member") {
      return resolveAdminNotificationDelivery().mode === "production";
    }
    return resolveWelcomeNotificationDelivery(memberEmail).mode === "production";
  }

  return false;
}

/** @deprecated Prefer registrationNotificationIdempotencyKey("admin_new_member", userId). */
export function adminNewUserIdempotencyKey(userId: string): string {
  return registrationNotificationIdempotencyKey("admin_new_member", userId);
}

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

export function isAuthEmailVerified(user: User | null | undefined, legacyVerified?: boolean): boolean {
  if (typeof legacyVerified === "boolean") return legacyVerified;
  return Boolean(user?.email_confirmed_at);
}

/**
 * Legacy `sent_at` is NOT NULL DEFAULT now() (pre-outbox schema).
 * Pending/deferred rows must not look "delivered": use epoch until a real send/skip.
 * Authoritative delivery signal remains delivery_status + resend_id (non-mock).
 */
export const OUTBOX_NOT_DELIVERED_SENT_AT = "1970-01-01T00:00:00.000Z";

async function loadAuthoritativeAuthUser(
  admin: ServiceSb,
  userId: string,
  fallback: User | null | undefined,
): Promise<User | null> {
  try {
    const { data, error } = await admin.auth.admin.getUserById(userId);
    if (!error && data?.user) return data.user;
  } catch {
    /* fall through */
  }
  return fallback ?? null;
}

type ProfileNotifySnapshot = {
  fullName: string;
  fireNepalId: string | null;
  planLabel: string;
  statusLabel: string;
  createdAt: string | null;
};

async function loadProfileForNotify(admin: ServiceSb, userId: string): Promise<ProfileNotifySnapshot | null> {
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
        JSON.stringify({ event: "profile_lookup_failed", userId, message: safeLogDetail(base.error.message, 400) }),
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
  const bucket = membershipUiBucket({
    planType: canonical.plan as PlanType,
    expiresAtIso: canonical.membershipExpiry,
    suspendedAtIso: canonical.suspendedAt,
    archivedAtIso: canonical.archivedAt,
  });

  return {
    fullName,
    fireNepalId,
    planLabel: planTypeLabel(canonical.plan as PlanType),
    statusLabel: MEMBERSHIP_UI_BUCKET_LABEL[bucket],
    createdAt,
  };
}

function nextRetryIso(attemptCount: number): string {
  const delay = Math.min(RETRY_BASE_MS * 2 ** Math.max(0, attemptCount - 1), 60 * 60 * 1000);
  return new Date(Date.now() + delay).toISOString();
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/**
 * Poll until user_profiles.fire_nepal_id is committed (DB trigger assigns on insert).
 * Returns the ID + when it was first observed so latency can be reported.
 */
export async function waitForFireNepalId(
  admin: ServiceSb,
  userId: string,
  opts?: { timeoutMs?: number; pollMs?: number },
): Promise<{ fireNepalId: string | null; observedAtIso: string | null; waitedMs: number }> {
  const timeoutMs = opts?.timeoutMs ?? FIRE_NEPAL_ID_READY_TIMEOUT_MS;
  const pollMs = opts?.pollMs ?? FIRE_NEPAL_ID_READY_POLL_MS;
  const started = Date.now();

  while (Date.now() - started <= timeoutMs) {
    const profile = await loadProfileForNotify(admin, userId);
    if (profile?.fireNepalId) {
      const waitedMs = Date.now() - started;
      console.info(
        LOG_PREFIX,
        JSON.stringify({
          event: "fire_nepal_id_ready",
          userId,
          fireNepalId: profile.fireNepalId,
          waitedMs,
          observedAt: new Date().toISOString(),
        }),
      );
      return { fireNepalId: profile.fireNepalId, observedAtIso: new Date().toISOString(), waitedMs };
    }
    await sleep(pollMs);
  }

  const waitedMs = Date.now() - started;
  console.info(LOG_PREFIX, JSON.stringify({ event: "fire_nepal_id_wait_timeout", userId, waitedMs }));
  return { fireNepalId: null, observedAtIso: null, waitedMs };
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
    sent_at?: string | null;
  },
  opts?: { touchSentAt?: boolean },
): Promise<void> {
  const touchSentAt = opts?.touchSentAt ?? (patch.delivery_status === "sent" || patch.delivery_status === "skipped");
  const { sent_at: patchSentAt, ...rest } = patch;
  const { error } = await admin
    .from("admin_new_user_emails")
    .update({
      ...rest,
      updated_at: new Date().toISOString(),
      ...(touchSentAt
        ? { sent_at: new Date().toISOString() }
        : patchSentAt !== undefined && patchSentAt !== null
          ? { sent_at: patchSentAt }
          : {}),
    })
    .eq("id", rowId);
  if (error) {
    console.error(
      LOG_PREFIX,
      JSON.stringify({ event: "outbox_update_failed", rowId, message: safeLogDetail(error.message, 400) }),
    );
  }
}

export async function enqueueRegistrationNotification(params: {
  admin: ServiceSb;
  userId: string;
  email: string;
  notificationType: RegistrationNotificationType;
  fireNepalId: string | null;
  registrationMethod: string;
}): Promise<{ ok: boolean; rowId?: string; skipped?: boolean; reason?: string }> {
  const userId = params.userId.trim();
  const email = params.email.trim().toLowerCase();
  const idempotencyKey = registrationNotificationIdempotencyKey(params.notificationType, userId);

  try {
    const existing = await params.admin
      .from("admin_new_user_emails")
      .select("id, delivery_status, attempt_count, max_attempts, notification_type, provider_message, resend_id, email")
      .eq("user_id", userId)
      .eq("notification_type", params.notificationType)
      .maybeSingle();

    if (existing.error) {
      // Pre-notification_type schema: fall back to user_id-only lookup for admin rows.
      if (isOutboxSchemaUnavailable(existing.error) && params.notificationType === "admin_new_member") {
        const legacy = await params.admin
          .from("admin_new_user_emails")
          .select("id, delivery_status, provider_message, resend_id, email")
          .eq("user_id", userId)
          .maybeSingle();
        if (legacy.error && isOutboxSchemaUnavailable(legacy.error)) {
          return { ok: false, reason: "outbox_unavailable" };
        }
        if (legacy.data?.id) {
          const reopenLegacy = canReopenOutboxForCurrentDelivery(
            "admin_new_member",
            (legacy.data.email ?? email).trim().toLowerCase(),
            legacy.data,
          );
          if (legacy.data.delivery_status === "sent" && !reopenLegacy) {
            return { ok: true, skipped: true, reason: "already_sent", rowId: legacy.data.id };
          }
          return { ok: true, rowId: legacy.data.id };
        }
      } else if (isOutboxSchemaUnavailable(existing.error)) {
        return { ok: false, reason: "outbox_unavailable" };
      } else {
        console.error(
          LOG_PREFIX,
          JSON.stringify({
            event: "outbox_lookup_failed",
            userId,
            type: params.notificationType,
            message: safeLogDetail(existing.error.message, 400),
          }),
        );
      }
    }

    if (existing.data?.id) {
      const reopenExisting = canReopenOutboxForCurrentDelivery(
        params.notificationType,
        (existing.data.email ?? email).trim().toLowerCase(),
        existing.data,
      );
      if (existing.data.delivery_status === "sent" && !reopenExisting) {
        return { ok: true, skipped: true, reason: "already_sent", rowId: existing.data.id };
      }
      if (existing.data.delivery_status === "skipped" && !reopenExisting) {
        return { ok: true, skipped: true, reason: "already_skipped", rowId: existing.data.id };
      }
      return { ok: true, rowId: existing.data.id };
    }

    const insertPayload = {
      user_id: userId,
      email,
      delivery_status: "pending" as const,
      // Column is NOT NULL DEFAULT now(); epoch = not delivered yet (status/resend_id are SOT).
      sent_at: OUTBOX_NOT_DELIVERED_SENT_AT,
      subject: null,
      provider_message: null,
      resend_id: null,
      idempotency_key: idempotencyKey,
      attempt_count: 0,
      max_attempts: MAX_ATTEMPTS_DEFAULT,
      next_retry_at: new Date().toISOString(),
      fire_nepal_id: params.fireNepalId,
      registration_method: params.registrationMethod,
      notification_type: params.notificationType,
    };

    const { data, error } = await params.admin
      .from("admin_new_user_emails")
      .insert(insertPayload)
      .select("id")
      .maybeSingle();

    if (!error && data?.id) {
      console.info(
        LOG_PREFIX,
        JSON.stringify({
          event: "outbox_enqueued",
          userId,
          type: params.notificationType,
          rowId: data.id,
        }),
      );
      return { ok: true, rowId: data.id };
    }

    if (error && isUniqueViolation(error)) {
      const again = await params.admin
        .from("admin_new_user_emails")
        .select("id, delivery_status, provider_message, resend_id, email")
        .eq("user_id", userId)
        .eq("notification_type", params.notificationType)
        .maybeSingle();
      if (again.data?.id) {
        const reopenRace = canReopenOutboxForCurrentDelivery(
          params.notificationType,
          (again.data.email ?? email).trim().toLowerCase(),
          again.data,
        );
        if (again.data.delivery_status === "sent" && !reopenRace) {
          return { ok: true, skipped: true, reason: "already_sent", rowId: again.data.id };
        }
        return {
          ok: true,
          rowId: again.data.id,
          reason: reopenRace
            ? isMockOutboxDelivery(again.data)
              ? "reopen_mock"
              : "reopen_preview_test"
            : "already_enqueued",
        };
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
          type: params.notificationType,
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
      JSON.stringify({
        event: "outbox_enqueue_exception",
        userId,
        type: params.notificationType,
        message: safeLogDetail(msg, 400),
      }),
    );
    return { ok: false, reason: "exception" };
  }
}

/** @deprecated Prefer enqueueRegistrationNotification with admin_new_member. */
export async function enqueueAdminNewUserNotification(params: {
  admin: ServiceSb;
  userId: string;
  email: string;
  fireNepalId: string | null;
  registrationMethod: string;
}): Promise<{ ok: boolean; rowId?: string; skipped?: boolean; reason?: string }> {
  return enqueueRegistrationNotification({ ...params, notificationType: "admin_new_member" });
}

export async function processRegistrationOutboxRow(params: {
  admin: ServiceSb;
  rowId: string;
  authUser?: User | null;
  legacyVerified?: boolean;
  legacyName?: string;
}): Promise<{ ok: boolean; skipped?: boolean; reason?: string }> {
  const { admin, rowId } = params;
  const { data: row, error } = await admin.from("admin_new_user_emails").select("*").eq("id", rowId).maybeSingle();
  if (error || !row) return { ok: false, reason: "row_not_found" };

  const notificationType: RegistrationNotificationType =
    row.notification_type === "user_welcome" ? "user_welcome" : "admin_new_member";

  const userId = row.user_id;
  const memberEmailForRouting = (row.email ?? "").trim().toLowerCase();
  const reopenRow = canReopenOutboxForCurrentDelivery(notificationType, memberEmailForRouting, row);
  const reopenReason = isMockOutboxDelivery(row)
    ? "reopen_after_mock"
    : isPreviewTestOutboxDelivery(row)
      ? "reopen_after_preview_test"
      : "reopen_after_non_prod";

  if (row.delivery_status === "sent" && !reopenRow) {
    return { ok: true, skipped: true, reason: "already_sent" };
  }
  if (row.delivery_status === "skipped" && !reopenRow) {
    return { ok: true, skipped: true, reason: "already_skipped" };
  }

  const key = inflightKey(notificationType, userId);
  if (inflightKeys.has(key)) return { ok: true, skipped: true, reason: "inflight" };
  inflightKeys.add(key);

  try {
    if (reopenRow) {
      await markOutbox(
        admin,
        rowId,
        {
          delivery_status: "pending",
          provider_message: reopenReason,
          resend_id: null,
          attempt_count: 0,
          next_retry_at: new Date().toISOString(),
        },
        { touchSentAt: false },
      );
      row.delivery_status = "pending";
      row.attempt_count = 0;
      row.provider_message = reopenReason;
      row.resend_id = null;
      console.info(
        LOG_PREFIX,
        JSON.stringify({
          event: "reopen_outbox_row",
          userId,
          type: notificationType,
          rowId,
          reason: reopenReason,
        }),
      );
    }

    // Authoritative verification comes from Auth Admin API (not a stale client session user).
    const authUser = await loadAuthoritativeAuthUser(admin, userId, params.authUser);

    const profile = await loadProfileForNotify(admin, userId);
    const fireNepalId = profile?.fireNepalId ?? row.fire_nepal_id ?? null;

    // SOT gate: both notifications wait for FIRE Nepal ID persistence.
    // Do not burn attempt_count while waiting — cron is fallback only.
    if (!fireNepalId) {
      await markOutbox(
        admin,
        rowId,
        {
          delivery_status: "pending",
          provider_message: "awaiting_fire_nepal_id",
          next_retry_at: new Date(Date.now() + AWAITING_FIRE_NEPAL_ID_RETRY_MS).toISOString(),
          sent_at: OUTBOX_NOT_DELIVERED_SENT_AT,
        },
        { touchSentAt: false },
      );
      console.info(LOG_PREFIX, JSON.stringify({ event: "defer_missing_fire_nepal_id", userId, type: notificationType, rowId }));
      return { ok: false, reason: "awaiting_fire_nepal_id" };
    }

    // Welcome emails wait for verified account email; release the same pending row later.
    // Immediate processExistingOnly release ignores next_retry_at (cron is fallback only).
    if (notificationType === "user_welcome" && !isAuthEmailVerified(authUser, params.legacyVerified)) {
      await markOutbox(
        admin,
        rowId,
        {
          delivery_status: "pending",
          provider_message: "awaiting_email_verification",
          fire_nepal_id: fireNepalId,
          next_retry_at: new Date(Date.now() + AWAITING_EMAIL_VERIFICATION_RETRY_MS).toISOString(),
          sent_at: OUTBOX_NOT_DELIVERED_SENT_AT,
        },
        { touchSentAt: false },
      );
      console.info(
        LOG_PREFIX,
        JSON.stringify({
          event: "defer_unverified_email",
          userId,
          rowId,
          hasEmailConfirmedAt: Boolean(authUser?.email_confirmed_at),
        }),
      );
      return { ok: false, reason: "awaiting_email_verification" };
    }

    if (row.attempt_count >= row.max_attempts) {
      await markOutbox(admin, rowId, {
        delivery_status: "failed",
        provider_message: "max_attempts_exhausted",
        next_retry_at: null,
      });
      return { ok: false, reason: "max_attempts" };
    }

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

    const meta = (authUser?.user_metadata ?? {}) as Record<string, unknown>;
    const metaName =
      (typeof meta.name === "string" && meta.name.trim()) ||
      (typeof meta.full_name === "string" && meta.full_name.trim()) ||
      "";
    const fullName = profile?.fullName || params.legacyName?.trim() || metaName || "";
    const memberEmail = (authUser?.email ?? row.email).trim().toLowerCase();
    const registeredAtIso = authUser?.created_at ?? profile?.createdAt ?? new Date().toISOString();
    const registrationMethod = row.registration_method?.trim() || detectRegistrationMethod(authUser);
    const planLabel = profile?.planLabel ?? "Free";
    const statusLabel = profile?.statusLabel ?? "Free";
    const siteOrigin = getSiteOrigin();
    const idempotencyKey =
      row.idempotency_key || registrationNotificationIdempotencyKey(notificationType, userId);
    const dispatchStartedAt = Date.now();

    if (notificationType === "admin_new_member") {
      const result = await sendAdminOutbox({
        admin,
        rowId,
        userId,
        fireNepalId,
        fullName,
        memberEmail,
        registeredAtIso,
        registrationMethod,
        planLabel,
        verification: emailVerificationLabel(authUser, params.legacyVerified),
        siteOrigin,
        idempotencyKey,
        nextAttempt,
        authUser,
      });
      if (result.ok && !result.skipped) {
        console.info(
          LOG_PREFIX,
          JSON.stringify({
            event: "admin_dispatch_latency",
            userId,
            rowId,
            fireNepalId,
            dispatchLatencyMs: Date.now() - dispatchStartedAt,
            dispatchedAt: new Date().toISOString(),
          }),
        );
      }
      return result;
    }

    const result = await sendWelcomeOutbox({
      admin,
      rowId,
      userId,
      fireNepalId,
      fullName,
      memberEmail,
      registeredAtIso,
      planLabel,
      statusLabel,
      siteOrigin,
      idempotencyKey,
      nextAttempt,
      registrationMethod,
    });
    if (result.ok && !result.skipped) {
      console.info(
        LOG_PREFIX,
        JSON.stringify({
          event: "welcome_dispatch_latency",
          userId,
          rowId,
          fireNepalId,
          dispatchLatencyMs: Date.now() - dispatchStartedAt,
          dispatchedAt: new Date().toISOString(),
        }),
      );
    }
    return result;
  } catch (e) {
    const raw = e instanceof Error ? e.stack ?? e.message : String(e);
    console.error(
      LOG_PREFIX,
      JSON.stringify({ event: "notification_failed", userId, message: safeLogDetail(raw, 500) }),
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
    inflightKeys.delete(key);
  }
}

/** @deprecated Prefer processRegistrationOutboxRow. */
export async function processAdminNewUserOutboxRow(params: {
  admin: ServiceSb;
  rowId: string;
  authUser?: User | null;
  legacyVerified?: boolean;
  legacyName?: string;
}): Promise<{ ok: boolean; skipped?: boolean; reason?: string }> {
  return processRegistrationOutboxRow(params);
}

async function sendAdminOutbox(args: {
  admin: ServiceSb;
  rowId: string;
  userId: string;
  fireNepalId: string;
  fullName: string;
  memberEmail: string;
  registeredAtIso: string;
  registrationMethod: string;
  planLabel: string;
  verification: string;
  siteOrigin: string;
  idempotencyKey: string;
  nextAttempt: number;
  authUser: User | null;
}): Promise<{ ok: boolean; skipped?: boolean; reason?: string }> {
  const delivery = resolveAdminNotificationDelivery();
  if (delivery.mode === "skip") {
    await markOutbox(args.admin, args.rowId, {
      delivery_status: "skipped",
      provider_message: delivery.reason,
      fire_nepal_id: args.fireNepalId,
      next_retry_at: null,
    });
    return { ok: true, skipped: true, reason: delivery.reason };
  }

  const communityStats = await fetchCommunityGrowthStats(args.admin);
  const testDelivery = delivery.mode === "test" || delivery.mode === "mock";
  const tpl = buildAdminNewUserEmail({
    fullName: args.fullName,
    fireNepalId: args.fireNepalId,
    email: args.memberEmail,
    membershipPlanLabel: args.planLabel,
    registrationDate: formatRegistrationDate(args.registeredAtIso),
    registrationTimeWithTz: formatRegistrationTimeWithTz(args.registeredAtIso),
    emailVerificationStatus: args.verification,
    registrationMethod: args.registrationMethod,
    memberDetailsUrl: adminMemberDetailsUrl(args.userId, args.siteOrigin),
    adminDashboardUrl: adminPanelUrl(args.siteOrigin),
    logoUrl: resolveAdminNewUserLogoUrl(args.siteOrigin),
    communityStats,
    testDelivery,
  });

  if (delivery.mode === "mock") {
    // Never mark mock as real "sent" — that would suppress later Production/test Resend.
    await markOutbox(args.admin, args.rowId, {
      delivery_status: "skipped",
      subject: tpl.subject,
      provider_message: `mock:${delivery.reason}`,
      resend_id: `mock_admin_${args.userId.slice(0, 8)}`,
      fire_nepal_id: args.fireNepalId,
      registration_method: args.registrationMethod,
      next_retry_at: null,
    });
    console.info(
      LOG_PREFIX,
      JSON.stringify({
        event: "admin_email_mocked",
        userId: args.userId,
        reason: delivery.reason,
        diagnostics: getRegistrationDeliveryDiagnostics(),
      }),
    );
    return { ok: true, skipped: true, reason: "mocked" };
  }

  console.info(
    LOG_PREFIX,
    JSON.stringify({
      event: "admin_delivery_mode",
      userId: args.userId,
      mode: delivery.mode,
      vercelEnv: getRegistrationDeliveryDiagnostics().vercelEnv,
      hasAdminTestEmail: getRegistrationDeliveryDiagnostics().hasAdminTestEmail,
      hasResendApiKey: getRegistrationDeliveryDiagnostics().hasResendApiKey,
    }),
  );

  if (!isResendApiKeyConfigured()) {
    await markOutbox(args.admin, args.rowId, {
      delivery_status: "failed",
      subject: tpl.subject,
      provider_message: "resend_not_configured",
      fire_nepal_id: args.fireNepalId,
      next_retry_at: nextRetryIso(args.nextAttempt),
    });
    return { ok: false, reason: "resend_not_configured" };
  }

  const r = await sendEmailViaResend({
    from: resolveResendFromAddress(),
    to: [delivery.to],
    subject: tpl.subject,
    html: tpl.html,
    text: tpl.text,
    idempotencyKey: args.idempotencyKey,
  });

  if (!r.ok) {
    const temporary = r.status === 0 || r.status === 429 || r.status >= 500;
    await markOutbox(args.admin, args.rowId, {
      delivery_status: "failed",
      subject: tpl.subject,
      provider_message: r.message.slice(0, 2000),
      fire_nepal_id: args.fireNepalId,
      registration_method: args.registrationMethod,
      next_retry_at: temporary ? nextRetryIso(args.nextAttempt) : null,
    });
    console.error(
      LOG_PREFIX,
      JSON.stringify({
        event: "admin_email_failed",
        userId: args.userId,
        status: r.status,
        message: safeLogDetail(r.message, 500),
      }),
    );
    return { ok: false, reason: "send_failed" };
  }

  await markOutbox(args.admin, args.rowId, {
    delivery_status: "sent",
    subject: tpl.subject,
    provider_message: delivery.mode === "test" ? "test_recipient" : null,
    resend_id: r.id ?? null,
    fire_nepal_id: args.fireNepalId,
    registration_method: args.registrationMethod,
    next_retry_at: null,
  });
  console.info(
    LOG_PREFIX,
    JSON.stringify({
      event: "admin_email_sent",
      userId: args.userId,
      status: r.status,
      resendId: r.id ?? null,
      deliveryMode: delivery.mode,
    }),
  );
  return { ok: true };
}

async function sendWelcomeOutbox(args: {
  admin: ServiceSb;
  rowId: string;
  userId: string;
  fireNepalId: string;
  fullName: string;
  memberEmail: string;
  registeredAtIso: string;
  planLabel: string;
  statusLabel: string;
  siteOrigin: string;
  idempotencyKey: string;
  nextAttempt: number;
  registrationMethod: string;
}): Promise<{ ok: boolean; skipped?: boolean; reason?: string }> {
  const delivery = resolveWelcomeNotificationDelivery(args.memberEmail);
  if (delivery.mode === "skip") {
    await markOutbox(args.admin, args.rowId, {
      delivery_status: "skipped",
      provider_message: delivery.reason,
      fire_nepal_id: args.fireNepalId,
      next_retry_at: null,
    });
    return { ok: true, skipped: true, reason: delivery.reason };
  }

  const testDelivery = delivery.mode === "test" || delivery.mode === "mock";
  const tpl = buildUserWelcomeEmail({
    fullName: args.fullName,
    fireNepalId: args.fireNepalId,
    membershipPlanLabel: args.planLabel,
    membershipStatusLabel: args.statusLabel,
    memberSinceDate: formatRegistrationDate(args.registeredAtIso),
    logoUrl: resolveWelcomeLogoUrl(args.siteOrigin),
    startJourneyUrl: welcomeAppUrl(WELCOME_EMAIL_ROUTES.startJourney, args.siteOrigin),
    membershipPlansUrl: welcomeAppUrl(WELCOME_EMAIL_ROUTES.membershipPlans, args.siteOrigin),
    supportUrl: welcomeAppUrl(WELCOME_EMAIL_ROUTES.support, args.siteOrigin),
    profileUrl: welcomeAppUrl(WELCOME_EMAIL_ROUTES.profile, args.siteOrigin),
    incomeUrl: welcomeAppUrl(WELCOME_EMAIL_ROUTES.income, args.siteOrigin),
    budgetUrl: welcomeAppUrl(WELCOME_EMAIL_ROUTES.budget, args.siteOrigin),
    goalsUrl: welcomeAppUrl(WELCOME_EMAIL_ROUTES.goals, args.siteOrigin),
    fireJourneyUrl: welcomeAppUrl(WELCOME_EMAIL_ROUTES.fireJourney, args.siteOrigin),
    features: buildWelcomeFeatureCatalog(),
    siteOrigin: args.siteOrigin,
    testDelivery,
  });

  if (delivery.mode === "mock") {
    await markOutbox(args.admin, args.rowId, {
      delivery_status: "skipped",
      subject: tpl.subject,
      provider_message: `mock:${delivery.reason}`,
      resend_id: `mock_welcome_${args.userId.slice(0, 8)}`,
      fire_nepal_id: args.fireNepalId,
      registration_method: args.registrationMethod,
      next_retry_at: null,
    });
    console.info(
      LOG_PREFIX,
      JSON.stringify({
        event: "welcome_email_mocked",
        userId: args.userId,
        reason: delivery.reason,
        diagnostics: getRegistrationDeliveryDiagnostics(),
      }),
    );
    return { ok: true, skipped: true, reason: "mocked" };
  }

  console.info(
    LOG_PREFIX,
    JSON.stringify({
      event: "welcome_delivery_mode",
      userId: args.userId,
      mode: delivery.mode,
      vercelEnv: getRegistrationDeliveryDiagnostics().vercelEnv,
      hasWelcomeTestEmail: getRegistrationDeliveryDiagnostics().hasWelcomeTestEmail,
      hasResendApiKey: getRegistrationDeliveryDiagnostics().hasResendApiKey,
    }),
  );

  if (!isResendApiKeyConfigured()) {
    await markOutbox(args.admin, args.rowId, {
      delivery_status: "failed",
      subject: tpl.subject,
      provider_message: "resend_not_configured",
      fire_nepal_id: args.fireNepalId,
      next_retry_at: nextRetryIso(args.nextAttempt),
    });
    return { ok: false, reason: "resend_not_configured" };
  }

  const r = await sendEmailViaResend({
    from: resolveResendFromAddress(),
    to: [delivery.to],
    subject: tpl.subject,
    html: tpl.html,
    text: tpl.text,
    idempotencyKey: args.idempotencyKey,
  });

  if (!r.ok) {
    const temporary = r.status === 0 || r.status === 429 || r.status >= 500;
    await markOutbox(args.admin, args.rowId, {
      delivery_status: "failed",
      subject: tpl.subject,
      provider_message: r.message.slice(0, 2000),
      fire_nepal_id: args.fireNepalId,
      registration_method: args.registrationMethod,
      next_retry_at: temporary ? nextRetryIso(args.nextAttempt) : null,
    });
    console.error(
      LOG_PREFIX,
      JSON.stringify({
        event: "welcome_email_failed",
        userId: args.userId,
        status: r.status,
        message: safeLogDetail(r.message, 500),
      }),
    );
    return { ok: false, reason: "send_failed" };
  }

  await markOutbox(args.admin, args.rowId, {
    delivery_status: "sent",
    subject: tpl.subject,
    provider_message: delivery.mode === "test" ? "test_recipient" : null,
    resend_id: r.id ?? null,
    fire_nepal_id: args.fireNepalId,
    registration_method: args.registrationMethod,
    next_retry_at: null,
  });
  console.info(
    LOG_PREFIX,
    JSON.stringify({
      event: "welcome_email_sent",
      userId: args.userId,
      status: r.status,
      resendId: r.id ?? null,
      deliveryMode: delivery.mode,
    }),
  );
  return { ok: true };
}

/**
 * Enqueue + process both independent registration notifications immediately.
 * SOT: first persistence of FIRE Nepal ID. Cron is fallback for failed/interrupted delivery only.
 */
export async function notifyRegistrationEmails(params: {
  admin: ServiceSb | null | undefined;
  userId: string;
  email: string;
  authUser?: User | null;
  registrationMethod?: string;
  legacyVerified?: boolean;
  legacyName?: string;
  /**
   * When true, only process existing outbox rows (auth callback / login-safe).
   * Does not create rows for historical members with existing FIRE Nepal IDs.
   */
  processExistingOnly?: boolean;
  /** Skip the brief ID poll (tests / already-known ID). */
  skipIdWait?: boolean;
}): Promise<{
  ok: boolean;
  admin?: { ok: boolean; skipped?: boolean; reason?: string };
  welcome?: { ok: boolean; skipped?: boolean; reason?: string };
  reason?: string;
  timing?: {
    fireNepalIdObservedAt: string | null;
    fireNepalIdWaitMs: number;
    notifyStartedAt: string;
    notifyFinishedAt: string;
    totalMs: number;
  };
}> {
  const userId = params.userId.trim();
  if (!userId) return { ok: false, reason: "missing_user_id" };
  if (!params.admin) return { ok: false, reason: "admin_client_missing" };

  const email = params.email.trim().toLowerCase();
  if (!email.includes("@")) return { ok: false, reason: "invalid_user_email" };

  const notifyStartedAt = new Date().toISOString();
  const notifyStartedMs = Date.now();
  console.info(LOG_PREFIX, JSON.stringify({ event: "registration_notify", userId, processExistingOnly: Boolean(params.processExistingOnly) }));

  let fireNepalId: string | null = null;
  let fireNepalIdObservedAt: string | null = null;
  let fireNepalIdWaitMs = 0;

  if (!params.skipIdWait) {
    const ready = await waitForFireNepalId(params.admin, userId);
    fireNepalId = ready.fireNepalId;
    fireNepalIdObservedAt = ready.observedAtIso;
    fireNepalIdWaitMs = ready.waitedMs;
  }

  const profile = await loadProfileForNotify(params.admin, userId);
  fireNepalId = fireNepalId ?? profile?.fireNepalId ?? null;
  const method = params.registrationMethod ?? detectRegistrationMethod(params.authUser);
  const shared = {
    admin: params.admin,
    userId,
    email,
    fireNepalId,
    registrationMethod: method,
  };

  let adminEnq: { ok: boolean; rowId?: string; skipped?: boolean; reason?: string };
  let welcomeEnq: { ok: boolean; rowId?: string; skipped?: boolean; reason?: string };

  if (params.processExistingOnly) {
    const existingAdmin = await params.admin
      .from("admin_new_user_emails")
      .select("id, delivery_status, provider_message, resend_id, email")
      .eq("user_id", userId)
      .eq("notification_type", "admin_new_member")
      .maybeSingle();
    const existingWelcome = await params.admin
      .from("admin_new_user_emails")
      .select("id, delivery_status, provider_message, resend_id, email")
      .eq("user_id", userId)
      .eq("notification_type", "user_welcome")
      .maybeSingle();

    if (existingAdmin.error && isOutboxSchemaUnavailable(existingAdmin.error)) {
      return { ok: false, reason: "outbox_unavailable" };
    }

    const classifyExisting = (
      row: {
        id: string;
        delivery_status?: string | null;
        provider_message?: string | null;
        resend_id?: string | null;
        email?: string | null;
      } | null,
      notificationType: RegistrationNotificationType,
    ): { ok: boolean; rowId?: string; skipped?: boolean; reason?: string } => {
      if (!row?.id) return { ok: true, skipped: true, reason: "no_outbox_row" };
      const reopen = canReopenOutboxForCurrentDelivery(
        notificationType,
        (row.email ?? email).trim().toLowerCase(),
        row,
      );
      if (row.delivery_status === "sent" && !reopen) {
        return { ok: true, rowId: row.id, skipped: true, reason: "already_sent" };
      }
      return { ok: true, rowId: row.id, skipped: false };
    };

    adminEnq = classifyExisting(existingAdmin.data, "admin_new_member");
    welcomeEnq = classifyExisting(existingWelcome.data, "user_welcome");
  } else {
    adminEnq = await enqueueRegistrationNotification({
      ...shared,
      notificationType: "admin_new_member",
    });
    welcomeEnq = await enqueueRegistrationNotification({
      ...shared,
      notificationType: "user_welcome",
    });
  }

  if (!adminEnq.ok && adminEnq.reason === "outbox_unavailable") {
    console.info(LOG_PREFIX, JSON.stringify({ event: "outbox_unavailable", userId }));
    return {
      ok: false,
      reason: "outbox_unavailable",
      admin: { ok: false, reason: "outbox_unavailable" },
      welcome: { ok: false, reason: "outbox_unavailable" },
    };
  }

  const adminResult =
    adminEnq.rowId && !(adminEnq.skipped && adminEnq.reason === "already_sent")
      ? await processRegistrationOutboxRow({
          admin: params.admin,
          rowId: adminEnq.rowId,
          authUser: params.authUser,
          legacyVerified: params.legacyVerified,
          legacyName: params.legacyName ?? profile?.fullName,
        })
      : { ok: true, skipped: true, reason: adminEnq.reason ?? "already_sent" };

  const welcomeResult =
    welcomeEnq.rowId && !(welcomeEnq.skipped && welcomeEnq.reason === "already_sent")
      ? await processRegistrationOutboxRow({
          admin: params.admin,
          rowId: welcomeEnq.rowId,
          authUser: params.authUser,
          legacyVerified: params.legacyVerified,
          legacyName: params.legacyName ?? profile?.fullName,
        })
      : { ok: true, skipped: true, reason: welcomeEnq.reason ?? "already_sent" };

  const notifyFinishedAt = new Date().toISOString();
  const totalMs = Date.now() - notifyStartedMs;
  console.info(
    LOG_PREFIX,
    JSON.stringify({
      event: "registration_notify_complete",
      userId,
      fireNepalId,
      fireNepalIdObservedAt,
      fireNepalIdWaitMs,
      adminReason: adminResult.reason ?? (adminResult.ok ? "sent" : "failed"),
      welcomeReason: welcomeResult.reason ?? (welcomeResult.ok ? "sent" : "failed"),
      totalMs,
      notifyStartedAt,
      notifyFinishedAt,
    }),
  );

  return {
    ok: true,
    admin: adminResult,
    welcome: welcomeResult,
    timing: {
      fireNepalIdObservedAt,
      fireNepalIdWaitMs,
      notifyStartedAt,
      notifyFinishedAt,
      totalMs,
    },
  };
}

/**
 * Sends / enqueues the admin new-user registration email via the durable outbox.
 * Kept for backward-compatible callers; prefer notifyRegistrationEmails.
 */
export async function notifyAdminNewUserRegistration(params: {
  admin: ServiceSb | null | undefined;
  userId: string;
  email: string;
  authUser?: User | null;
  registrationMethod?: string;
  legacyVerified?: boolean;
  legacyName?: string;
  processExistingOnly?: boolean;
  skipIdWait?: boolean;
}): Promise<{ ok: boolean; skipped?: boolean; reason?: string }> {
  const dual = await notifyRegistrationEmails(params);
  return dual.admin ?? { ok: dual.ok, reason: dual.reason };
}

/**
 * Age-based eligibility removed: delivery is gated by first-time signup enqueue +
 * outbox idempotency (never for ordinary login / already-sent rows).
 * Kept as a no-op true for valid timestamps so older callers stay compile-safe.
 */
export function isEligibleForRegistrationEnqueue(createdAtIso: string | null | undefined, _now = Date.now()): boolean {
  if (!createdAtIso) return false;
  const createdMs = Date.parse(createdAtIso);
  return Number.isFinite(createdMs);
}

export async function processAdminNewUserOutboxRetries(
  admin: ServiceSb,
  limit = 40,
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
    const result = await processRegistrationOutboxRow({ admin, rowId: row.id });
    if (result.ok && !result.skipped) sent += 1;
    else if (result.ok && result.skipped) skipped += 1;
    else failed += 1;
  }
  return { processed: (data ?? []).length, sent, failed, skipped };
}

export function __resetAdminNewUserEmailDedupeForTests(): void {
  inflightKeys.clear();
}
