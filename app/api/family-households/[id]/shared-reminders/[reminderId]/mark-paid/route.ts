import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { markSharedReminderPaid, requireUser } from "@/lib/family-household/server";
import { familyHouseholdApiError } from "@/lib/family-household/api-errors";

function bad(msg: string, status = 400) {
  return NextResponse.json({ ok: false, error: msg }, { status });
}

export async function POST(
  _request: Request,
  ctx: { params: Promise<{ id: string; reminderId: string }> | { id: string; reminderId: string } },
) {
  if (!isSupabaseConfigured()) return bad("Supabase is not configured", 503);
  const { id: householdId, reminderId } = await Promise.resolve(ctx.params);
  try {
    const sb = await createServerSupabaseClient();
    const user = await requireUser(sb);
    const result = await markSharedReminderPaid(sb, {
      householdId,
      reminderId,
      actorUserId: user.id,
    });
    return NextResponse.json({ ok: true, ...result });
  } catch (e) {
    return familyHouseholdApiError(e);
  }
}
