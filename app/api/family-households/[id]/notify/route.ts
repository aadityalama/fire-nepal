import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { buildNotifyPreview, requireUser, sendFamilyNotify } from "@/lib/family-household/server";

function bad(msg: string, status = 400) {
  return NextResponse.json({ ok: false, error: msg }, { status });
}

export async function POST(request: Request, ctx: { params: Promise<{ id: string }> | { id: string } }) {
  if (!isSupabaseConfigured()) return bad("Supabase is not configured", 503);
  const { id: householdId } = await Promise.resolve(ctx.params);
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return bad("Invalid JSON");
  }
  const o = raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
  const confirm = o.confirm === true;
  const yellowWindowDays =
    typeof o.yellowWindowDays === "number" && Number.isFinite(o.yellowWindowDays)
      ? Math.min(60, Math.max(1, Math.round(o.yellowWindowDays)))
      : 10;
  const idempotencyKey = typeof o.idempotencyKey === "string" ? o.idempotencyKey.trim() : "";

  try {
    const sb = await createServerSupabaseClient();
    const user = await requireUser(sb);
    const preview = await buildNotifyPreview(sb, {
      householdId,
      actorUserId: user.id,
      yellowWindowDays,
    });

    if (!confirm) {
      return NextResponse.json({ ok: true, preview, requiresConfirmation: true });
    }

    if (!idempotencyKey) return bad("idempotencyKey required when confirm=true");
    const origin = request.headers.get("origin") ?? undefined;
    const result = await sendFamilyNotify(sb, {
      householdId,
      actorUserId: user.id,
      actorEmail: user.email,
      yellowWindowDays,
      idempotencyKey,
      origin,
    });

    // Never claim email success from in-app alone
    return NextResponse.json({
      ok: result.ok,
      preview,
      delivery: {
        batchId: result.batchId,
        inAppSent: result.inAppSent,
        emailSent: result.emailSent,
        emailFailed: result.emailFailed,
        skipped: result.skipped,
        rateLimited: result.rateLimited === true,
        perRecipient: result.perRecipient,
        emailConfigured: result.emailSent > 0 || result.emailFailed > 0,
      },
      error: result.error,
    });
  } catch (e) {
    const err = e as Error & { status?: number };
    return bad(err.message || "Server error", err.status ?? 500);
  }
}
