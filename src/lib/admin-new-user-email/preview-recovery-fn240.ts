/**
 * TEMPORARY Preview-only recovery helpers for FN-2026-000240.
 * DELETE this module + related route/page before Production merge of PR #125.
 */

import type { SupabaseClient } from "@supabase/supabase-js";
import {
  getRegistrationDeliveryDiagnostics,
  isAdminNotificationProductionEnv,
  isRealOrTestDeliveryMode,
} from "@/lib/admin-new-user-email/env";
import type { Database } from "@/types/supabase-database";

export const PREVIEW_RECOVERY_FN240 = {
  fireNepalId: "FN-2026-000240",
  userId: "53799b01-c0c7-42ea-b6bb-d70ee5afa7d6",
  /** Hold pending/failed rows long enough that Production cron cannot race. */
  cronHoldMs: 7 * 24 * 60 * 60 * 1000,
  path: "/preview-recovery/fn-2026-000240",
  apiPath: "/api/preview-recovery/fn-2026-000240",
} as const;

type ServiceSb = SupabaseClient<Database>;

export type PreviewRecoveryOutboxSnapshot = {
  notificationType: "admin_new_member" | "user_welcome";
  deliveryStatus: string | null;
  providerMessage: string | null;
  resendId: string | null;
  isMock: boolean;
  sentAt: string | null;
  nextRetryAt: string | null;
};

export function isPreviewRecoveryRuntimeAllowed(): boolean {
  if (isAdminNotificationProductionEnv()) return false;
  const vercelEnv = process.env.VERCEL_ENV?.trim().toLowerCase();
  if (vercelEnv === "production") return false;
  // Preview / development / local only.
  return true;
}

export function getPreviewRecoveryReadiness() {
  const diagnostics = getRegistrationDeliveryDiagnostics();
  const ready =
    !diagnostics.isProductionEnv &&
    diagnostics.adminMode === "test" &&
    diagnostics.welcomeMode === "test" &&
    diagnostics.hasAdminTestEmail &&
    diagnostics.hasWelcomeTestEmail &&
    diagnostics.hasResendApiKey &&
    isRealOrTestDeliveryMode(diagnostics.adminMode) &&
    isRealOrTestDeliveryMode(diagnostics.welcomeMode);

  return {
    allowedRuntime: isPreviewRecoveryRuntimeAllowed(),
    readyToDispatch: ready,
    delivery: diagnostics,
    target: {
      fireNepalId: PREVIEW_RECOVERY_FN240.fireNepalId,
      userId: PREVIEW_RECOVERY_FN240.userId,
    },
  };
}

function isMockMarker(row: { provider_message?: string | null; resend_id?: string | null }): boolean {
  const msg = (row.provider_message ?? "").trim();
  const rid = (row.resend_id ?? "").trim();
  return msg.startsWith("mock:") || rid.startsWith("mock_");
}

export async function loadPreviewRecoveryOutbox(admin: ServiceSb): Promise<PreviewRecoveryOutboxSnapshot[]> {
  const { data, error } = await admin
    .from("admin_new_user_emails")
    .select("notification_type, delivery_status, provider_message, resend_id, sent_at, next_retry_at")
    .eq("user_id", PREVIEW_RECOVERY_FN240.userId)
    .order("notification_type", { ascending: true });

  if (error) {
    throw new Error(error.message.slice(0, 300));
  }

  return (data ?? []).map((row) => ({
    notificationType: row.notification_type === "user_welcome" ? "user_welcome" : "admin_new_member",
    deliveryStatus: row.delivery_status ?? null,
    providerMessage: row.provider_message ?? null,
    resendId: row.resend_id ?? null,
    isMock: isMockMarker(row),
    sentAt: row.sent_at ?? null,
    nextRetryAt: row.next_retry_at ?? null,
  }));
}

/**
 * Push pending/failed next_retry_at far ahead so Production cron cannot claim rows
 * while Preview recovery is about to reopen/send.
 */
export async function isolatePreviewRecoveryFromCron(admin: ServiceSb): Promise<{ held: number }> {
  const holdUntil = new Date(Date.now() + PREVIEW_RECOVERY_FN240.cronHoldMs).toISOString();
  const { data, error } = await admin
    .from("admin_new_user_emails")
    .update({
      next_retry_at: holdUntil,
      provider_message: "preview_recovery_cron_hold_fn240",
      updated_at: new Date().toISOString(),
    })
    .eq("user_id", PREVIEW_RECOVERY_FN240.userId)
    .in("delivery_status", ["pending", "failed"])
    .select("id");

  if (error) {
    throw new Error(error.message.slice(0, 300));
  }
  return { held: data?.length ?? 0 };
}

export function summarizeChannel(
  rows: PreviewRecoveryOutboxSnapshot[],
  type: "admin_new_member" | "user_welcome",
): {
  ok: boolean;
  status: string | null;
  resendId: string | null;
  providerMessage: string | null;
  isMock: boolean;
  acceptedByResend: boolean;
} {
  const row = rows.find((r) => r.notificationType === type) ?? null;
  const resendId = row?.resendId ?? null;
  const isMock = Boolean(row?.isMock);
  const acceptedByResend =
    row?.deliveryStatus === "sent" && Boolean(resendId) && !isMock && !String(resendId).startsWith("mock_");
  return {
    ok: acceptedByResend,
    status: row?.deliveryStatus ?? null,
    resendId,
    providerMessage: row?.providerMessage ?? null,
    isMock,
    acceptedByResend,
  };
}
