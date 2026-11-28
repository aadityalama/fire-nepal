import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { requireUser } from "@/lib/family-household/server";
import {
  formatFamilyHouseholdDbError,
  isFamilyHouseholdSchemaMissingError,
} from "@/lib/family-household/db-errors";
import { familyHouseholdApiError } from "@/lib/family-household/api-errors";

function bad(msg: string, status = 400) {
  return NextResponse.json({ ok: false, error: msg }, { status });
}

export async function GET() {
  if (!isSupabaseConfigured()) return bad("Supabase is not configured", 503);
  try {
    const sb = await createServerSupabaseClient();
    const user = await requireUser(sb);
    const { data, error } = await sb
      .from("family_notifications")
      .select("*")
      .eq("recipient_user_id", user.id)
      .order("created_at", { ascending: false })
      .limit(50);
    if (error) {
      const msg = formatFamilyHouseholdDbError(error.message);
      return bad(msg, isFamilyHouseholdSchemaMissingError(error.message) ? 503 : 500);
    }
    return NextResponse.json({
      ok: true,
      notifications: (data ?? []).map((n) => ({
        id: n.id,
        householdId: n.household_id,
        kind: n.kind,
        title: n.title,
        body: n.body,
        payload: n.payload,
        readAt: n.read_at,
        createdAt: n.created_at,
      })),
    });
  } catch (e) {
    return familyHouseholdApiError(e);
  }
}

export async function PATCH(request: Request) {
  if (!isSupabaseConfigured()) return bad("Supabase is not configured", 503);
  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return bad("Invalid JSON");
  }
  const id =
    raw && typeof raw === "object" && typeof (raw as { id?: unknown }).id === "string"
      ? (raw as { id: string }).id
      : "";
  if (!id) return bad("id required");
  try {
    const sb = await createServerSupabaseClient();
    const user = await requireUser(sb);
    const { error } = await sb
      .from("family_notifications")
      .update({ read_at: new Date().toISOString() })
      .eq("id", id)
      .eq("recipient_user_id", user.id);
    if (error) {
      const msg = formatFamilyHouseholdDbError(error.message);
      return bad(msg, isFamilyHouseholdSchemaMissingError(error.message) ? 503 : 500);
    }
    return NextResponse.json({ ok: true });
  } catch (e) {
    return familyHouseholdApiError(e);
  }
}
