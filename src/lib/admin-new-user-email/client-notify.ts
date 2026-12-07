/**
 * Browser-side registration outbox notify.
 * Always same-origin + awaited (with keepalive) so mobile navigation cannot cancel welcome release.
 */

export type RegistrationClientNotifyReason = "signup" | "email_verified";

export async function notifyRegistrationEmailsClient(params: {
  userId: string;
  reason?: RegistrationClientNotifyReason;
  /** Default 20s — covers dual Resend acceptance after verification. */
  timeoutMs?: number;
}): Promise<{ ok: boolean; status?: number; error?: string }> {
  const userId = params.userId.trim();
  if (!userId) return { ok: false, error: "missing_user_id" };

  const controller = new AbortController();
  const timeoutMs = params.timeoutMs ?? 20_000;
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetch("/api/admin-notifications/new-user", {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({
        userId,
        ...(params.reason ? { reason: params.reason } : {}),
      }),
      signal: controller.signal,
      // Helps complete the request if the UI navigates immediately after await settles.
      keepalive: true,
    });
    if (!res.ok) {
      const body = (await res.json().catch(() => ({}))) as { error?: string };
      console.error("[auth] registration notify HTTP error", {
        status: res.status,
        error: body.error ?? null,
        reason: params.reason ?? "signup",
      });
      return { ok: false, status: res.status, error: body.error ?? `http_${res.status}` };
    }
    return { ok: true, status: res.status };
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    console.error("[auth] registration notify failed:", message.slice(0, 300));
    return { ok: false, error: message.slice(0, 200) };
  } finally {
    clearTimeout(timer);
  }
}
