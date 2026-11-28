import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createInvitation, requireUser, revokeInvitation } from "@/lib/family-household/server";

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
  const email =
    raw && typeof raw === "object" && typeof (raw as { email?: unknown }).email === "string"
      ? (raw as { email: string }).email
      : "";
  try {
    const sb = await createServerSupabaseClient();
    const user = await requireUser(sb);
    const origin = request.headers.get("origin") ?? undefined;
    const result = await createInvitation(sb, {
      householdId,
      ownerUserId: user.id,
      ownerEmail: user.email,
      email,
      origin,
    });
    return NextResponse.json({
      ok: true,
      invitation: result.invitation,
      emailSent: result.emailSent,
      emailError: result.emailError,
      // acceptUrl only returned to owner for copy/debug when email fails — still single-use token
      acceptUrl: result.emailSent ? undefined : result.acceptUrl,
    });
  } catch (e) {
    const err = e as Error & { status?: number };
    return bad(err.message || "Server error", err.status ?? 500);
  }
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> | { id: string } }) {
  if (!isSupabaseConfigured()) return bad("Supabase is not configured", 503);
  const { id: householdId } = await Promise.resolve(ctx.params);
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return bad("Invalid JSON");
  }
  const inviteId =
    raw && typeof raw === "object" && typeof (raw as { inviteId?: unknown }).inviteId === "string"
      ? (raw as { inviteId: string }).inviteId
      : "";
  const action =
    raw && typeof raw === "object" && typeof (raw as { action?: unknown }).action === "string"
      ? (raw as { action: string }).action
      : "";
  if (!inviteId || action !== "revoke") return bad("Expected { inviteId, action: 'revoke' }");
  try {
    const sb = await createServerSupabaseClient();
    const user = await requireUser(sb);
    await revokeInvitation(sb, householdId, inviteId, user.id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    const err = e as Error & { status?: number };
    return bad(err.message || "Server error", err.status ?? 500);
  }
}
