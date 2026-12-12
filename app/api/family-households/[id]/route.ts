import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import {
  enrichHouseholdMembers,
  getActiveMembership,
  leaveHousehold,
  listMembers,
  requireUser,
} from "@/lib/family-household/server";
import {
  formatFamilyHouseholdDbError,
  isFamilyHouseholdSchemaMissingError,
} from "@/lib/family-household/db-errors";
import { familyHouseholdApiError } from "@/lib/family-household/api-errors";

function bad(msg: string, status = 400) {
  return NextResponse.json({ ok: false, error: msg }, { status });
}

export async function GET(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!isSupabaseConfigured()) return bad("Supabase is not configured", 503);
  const { id } = await Promise.resolve(ctx.params);
  try {
    const sb = await createServerSupabaseClient();
    const user = await requireUser(sb);
    const membership = await getActiveMembership(sb, id, user.id);
    if (!membership) return bad("Not a household member", 403);
    const { data: household, error } = await sb.from("family_households").select("*").eq("id", id).single();
    if (error) {
      const msg = formatFamilyHouseholdDbError(error.message);
      return bad(msg, isFamilyHouseholdSchemaMissingError(error.message) ? 503 : 500);
    }
    const { data: accessMode, error: modeErr } = await sb.rpc("family_household_access_mode", {
      p_household_id: id,
    });
    if (modeErr) {
      const msg = formatFamilyHouseholdDbError(modeErr.message);
      return bad(msg, isFamilyHouseholdSchemaMissingError(modeErr.message) ? 503 : 500);
    }
    const members = await enrichHouseholdMembers(await listMembers(sb, id));
    const { data: invites } = await sb
      .from("family_household_invitations")
      .select("id,household_id,email,invited_by,status,expires_at,accepted_by,accepted_at,created_at")
      .eq("household_id", id)
      .order("created_at", { ascending: false })
      .limit(50);
    return NextResponse.json({
      ok: true,
      household: {
        id: household.id,
        name: household.name,
        ownerUserId: household.owner_user_id,
        createdAt: household.created_at,
        updatedAt: household.updated_at,
      },
      membership,
      accessMode: accessMode === "manage" || accessMode === "readonly" || accessMode === "blocked" ? accessMode : "blocked",
      members,
      invitations: (invites ?? []).map((i) => ({
        id: i.id,
        householdId: i.household_id,
        email: i.email,
        invitedBy: i.invited_by,
        status: i.status,
        expiresAt: i.expires_at,
        acceptedBy: i.accepted_by,
        acceptedAt: i.accepted_at,
        createdAt: i.created_at,
      })),
    });
  } catch (e) {
    return familyHouseholdApiError(e);
  }
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!isSupabaseConfigured()) return bad("Supabase is not configured", 503);
  const { id } = await ctx.params;

  try {
    const sb = await createServerSupabaseClient();
    await requireUser(sb);
    const body = await request.json().catch(() => null);

    if (body?.action === "rename") {
      const name = typeof body.name === "string" ? body.name.trim() : "";
      if (!name || name.length > 120) return bad("Invalid family name");

      const { error } = await sb.rpc("rename_family_household", {
        p_household_id: id,
        p_name: name,
      });
      if (error) {
        if (error.code === "42501") return bad(error.message, 403);
        if (error.code === "22023") return bad(error.message);
        throw new Error(error.message);
      }
    } else if (body?.action === "delete") {
      if (body.confirmation !== "DELETE") return bad("Confirmation required");

      const { error } = await sb.rpc("delete_family_household", {
        p_household_id: id,
        p_confirmation: body.confirmation,
      });
      if (error) {
        if (error.code === "42501") return bad(error.message, 403);
        if (error.code === "22023") return bad(error.message);
        throw new Error(error.message);
      }
    } else {
      return bad("Invalid action");
    }

    return NextResponse.json({ ok: true });
  } catch (e) {
    return familyHouseholdApiError(e);
  }
}

export async function DELETE(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!isSupabaseConfigured()) return bad("Supabase is not configured", 503);
  const { id } = await Promise.resolve(ctx.params);
  try {
    const sb = await createServerSupabaseClient();
    const user = await requireUser(sb);
    await leaveHousehold(sb, id, user.id);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return familyHouseholdApiError(e);
  }
}
