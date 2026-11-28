import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createHousehold, listHouseholdsForUser, requireUser } from "@/lib/family-household/server";

function bad(msg: string, status = 400) {
  return NextResponse.json({ ok: false, error: msg }, { status });
}

export async function GET() {
  if (!isSupabaseConfigured()) return bad("Supabase is not configured", 503);
  try {
    const sb = await createServerSupabaseClient();
    const user = await requireUser(sb);
    const households = await listHouseholdsForUser(sb, user.id);
    return NextResponse.json({ ok: true, households });
  } catch (e) {
    const err = e as Error & { status?: number };
    return bad(err.message || "Server error", err.status ?? 500);
  }
}

export async function POST(request: Request) {
  if (!isSupabaseConfigured()) return bad("Supabase is not configured", 503);
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return bad("Invalid JSON");
  }
  const name = raw && typeof raw === "object" && typeof (raw as { name?: unknown }).name === "string"
    ? (raw as { name: string }).name
    : "";
  try {
    const sb = await createServerSupabaseClient();
    const user = await requireUser(sb);
    const household = await createHousehold(sb, user.id, name);
    return NextResponse.json({ ok: true, household });
  } catch (e) {
    const err = e as Error & { status?: number };
    return bad(err.message || "Server error", err.status ?? 500);
  }
}
