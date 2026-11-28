import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { removeMember, requireUser } from "@/lib/family-household/server";

function bad(msg: string, status = 400) {
  return NextResponse.json({ ok: false, error: msg }, { status });
}

export async function DELETE(
  _request: Request,
  ctx: { params: Promise<{ id: string; memberId: string }> | { id: string; memberId: string } },
) {
  if (!isSupabaseConfigured()) return bad("Supabase is not configured", 503);
  const { id: householdId, memberId } = await Promise.resolve(ctx.params);
  try {
    const sb = await createServerSupabaseClient();
    const user = await requireUser(sb);
    await removeMember(sb, householdId, memberId, user.id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    const err = e as Error & { status?: number };
    return bad(err.message || "Server error", err.status ?? 500);
  }
}
