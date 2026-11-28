import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import {
  getActiveMembership,
  listSharedRemindersForMember,
  requireUser,
  revokeReminderShare,
  shareReminderWithHousehold,
} from "@/lib/family-household/server";

function bad(msg: string, status = 400) {
  return NextResponse.json({ ok: false, error: msg }, { status });
}

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> | { id: string } }) {
  if (!isSupabaseConfigured()) return bad("Supabase is not configured", 503);
  const { id: householdId } = await Promise.resolve(ctx.params);
  const url = new URL(request.url);
  const yellow = Number.parseInt(url.searchParams.get("yellowWindowDays") || "10", 10);
  try {
    const sb = await createServerSupabaseClient();
    const user = await requireUser(sb);
    const membership = await getActiveMembership(sb, householdId, user.id);
    if (!membership) return bad("Not a household member", 403);
    const reminders = await listSharedRemindersForMember(sb, householdId, user.id, yellow);
    return NextResponse.json({ ok: true, reminders, membership });
  } catch (e) {
    const err = e as Error & { status?: number };
    return bad(err.message || "Server error", err.status ?? 500);
  }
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
  const reminderId = typeof o.reminderId === "string" ? o.reminderId : "";
  const confirmShare = o.confirmShare === true;
  if (!reminderId) return bad("reminderId required");
  if (!confirmShare) return bad("confirmShare must be true — explicit owner confirmation required");
  try {
    const sb = await createServerSupabaseClient();
    const user = await requireUser(sb);
    const share = await shareReminderWithHousehold(sb, {
      userId: user.id,
      reminderId,
      householdId,
      canEdit: o.canEdit === true,
      canMarkPaid: o.canMarkPaid !== false,
      autoNotifyFamily: o.autoNotifyFamily === true,
    });
    return NextResponse.json({ ok: true, share });
  } catch (e) {
    const err = e as Error & { status?: number };
    return bad(err.message || "Server error", err.status ?? 500);
  }
}

export async function DELETE(request: Request, ctx: { params: Promise<{ id: string }> | { id: string } }) {
  if (!isSupabaseConfigured()) return bad("Supabase is not configured", 503);
  const { id: householdId } = await Promise.resolve(ctx.params);
  const url = new URL(request.url);
  const shareId = url.searchParams.get("shareId")?.trim() || "";
  if (!shareId) return bad("shareId required");
  try {
    const sb = await createServerSupabaseClient();
    const user = await requireUser(sb);
    await revokeReminderShare(sb, { userId: user.id, householdId, shareId });
    return NextResponse.json({ ok: true });
  } catch (e) {
    const err = e as Error & { status?: number };
    return bad(err.message || "Server error", err.status ?? 500);
  }
}
