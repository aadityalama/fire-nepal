import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { acceptInvitation, requireUser } from "@/lib/family-household/server";

function bad(msg: string, status = 400) {
  return NextResponse.json({ ok: false, error: msg }, { status });
}

export async function POST(request: Request) {
  if (!isSupabaseConfigured()) return bad("Supabase is not configured", 503);
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return bad("Invalid JSON");
  }
  const token =
    raw && typeof raw === "object" && typeof (raw as { token?: unknown }).token === "string"
      ? (raw as { token: string }).token.trim()
      : "";
  if (!token) return bad("Missing invitation token");
  try {
    const sb = await createServerSupabaseClient();
    const user = await requireUser(sb);
    const result = await acceptInvitation(sb, {
      rawToken: token,
      userId: user.id,
      userEmail: user.email,
    });
    return NextResponse.json({ ok: true, householdId: result.householdId });
  } catch (e) {
    const err = e as Error & { status?: number };
    return bad(err.message || "Server error", err.status ?? 500);
  }
}
