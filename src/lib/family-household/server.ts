import type { SupabaseClient } from "@supabase/supabase-js";
import { getMembershipByUserId } from "@/services/membership-service";
import { isResendApiKeyConfigured, resolveResendFromAddress, sendEmailViaResend } from "@/lib/resend-api";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/admin";
import { normalizeDueTime } from "@/lib/scheduled-reminders/schedule-logic";
import { buildFamilyInviteEmail, buildFamilyPingEmail } from "@/lib/family-household/email-templates";
import { isValidInviteEmail, normalizeInviteEmail, ownerMayManageFamilyReminders } from "@/lib/family-household/policy";
import {
  buildFamilyInviteAcceptUrl,
  buildFamilyWorkspaceUrl,
  generateInviteToken,
  hashInviteToken,
} from "@/lib/family-household/tokens";
import {
  FAMILY_INVITE_TTL_MS,
  FAMILY_PING_COOLDOWN_SECONDS,
  FAMILY_PING_MAX_PER_HOUR,
  type FamilyHousehold,
  type FamilyHouseholdInvitation,
  type FamilyHouseholdMember,
  type FamilyNotifyDeliveryResult,
  type FamilyNotifyPreview,
  type FamilyReminderShare,
} from "@/lib/family-household/types";
import {
  filterRemindersForFamilyPing,
  sumUpcomingAmountsNpr,
  type ShareableReminderRow,
} from "@/lib/family-household/yellow-window";
import { throwFamilyHouseholdDbError } from "@/lib/family-household/db-errors";
import { sanitizeAvatarForClientMirror } from "@/lib/profile-avatar";
import type { Database } from "@/types/supabase-database";

export {
  FAMILY_SCHEMA_UNAVAILABLE_USER_MESSAGE,
  familyHouseholdErrorStatus,
  formatFamilyHouseholdDbError,
  isFamilyHouseholdSchemaMissingError,
  throwFamilyHouseholdDbError,
} from "@/lib/family-household/db-errors";

type Sb = SupabaseClient<Database>;

function mapHousehold(row: Record<string, unknown>): FamilyHousehold {
  return {
    id: String(row.id),
    name: String(row.name),
    ownerUserId: String(row.owner_user_id),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function mapMember(row: Record<string, unknown>): FamilyHouseholdMember {
  return {
    id: String(row.id),
    householdId: String(row.household_id),
    userId: String(row.user_id),
    role: row.role === "owner" ? "owner" : "member",
    canViewShared: row.can_view_shared !== false,
    canEditShared: row.can_edit_shared === true,
    canMarkPaid: row.can_mark_paid !== false,
    canPing: row.can_ping === true || row.role === "owner",
    status: row.status === "removed" ? "removed" : "active",
    joinedAt: String(row.joined_at),
    removedAt: row.removed_at == null ? null : String(row.removed_at),
  };
}

function mapInvite(row: Record<string, unknown>): FamilyHouseholdInvitation {
  return {
    id: String(row.id),
    householdId: String(row.household_id),
    email: String(row.email),
    invitedBy: String(row.invited_by),
    status: row.status as FamilyHouseholdInvitation["status"],
    expiresAt: String(row.expires_at),
    acceptedBy: row.accepted_by == null ? null : String(row.accepted_by),
    acceptedAt: row.accepted_at == null ? null : String(row.accepted_at),
    createdAt: String(row.created_at),
  };
}

function mapShare(row: Record<string, unknown>): FamilyReminderShare {
  return {
    id: String(row.id),
    reminderId: String(row.reminder_id),
    householdId: String(row.household_id),
    sharedBy: String(row.shared_by),
    canEdit: row.can_edit === true,
    canMarkPaid: row.can_mark_paid !== false,
    autoNotifyFamily: row.auto_notify_family === true,
    sharedAt: String(row.shared_at),
    revokedAt: row.revoked_at == null ? null : String(row.revoked_at),
  };
}

export async function requireUser(sb: Sb): Promise<{ id: string; email: string }> {
  const { data, error } = await sb.auth.getUser();
  if (error || !data.user) throw Object.assign(new Error("Unauthorized — sign in to use Family Reminders"), { status: 401 });
  const email = (data.user.email ?? "").trim().toLowerCase();
  if (!email) throw Object.assign(new Error("Account email required"), { status: 400 });
  return { id: data.user.id, email };
}


function requireServiceRole(): Sb {
  const admin = createSupabaseServiceRoleClient();
  if (!admin) throw Object.assign(new Error("Server misconfigured"), { status: 503 });
  return admin;
}

export async function assertHouseholdManage(sb: Sb, householdId: string): Promise<void> {
  const { data, error } = await sb.rpc("family_household_access_mode", { p_household_id: householdId });
  if (error) throwFamilyHouseholdDbError(error.message);
  if (data === "blocked") {
    throw Object.assign(
      new Error("Family access is blocked while the household owner is suspended or archived"),
      { status: 403 },
    );
  }
  if (data !== "manage") {
    throw Object.assign(new Error("Family changes are paused until the owner renews Elite"), { status: 403 });
  }
}

export async function assertOwnerElite(sb: Sb, userId: string): Promise<void> {
  const membership = await getMembershipByUserId(sb, userId);
  const gate = ownerMayManageFamilyReminders(membership);
  if (!gate.allowed) throw Object.assign(new Error(gate.reason ?? "Elite required"), { status: 403 });
}

export async function getActiveMembership(
  sb: Sb,
  householdId: string,
  userId: string,
): Promise<FamilyHouseholdMember | null> {
  const { data, error } = await sb
    .from("family_household_members")
    .select("*")
    .eq("household_id", householdId)
    .eq("user_id", userId)
    .eq("status", "active")
    .maybeSingle();
  if (error) throwFamilyHouseholdDbError(error.message);
  return data ? mapMember(data as never) : null;
}

export async function createHousehold(sb: Sb, userId: string, name: string): Promise<FamilyHousehold> {
  await assertOwnerElite(sb, userId);
  const trimmed = name.trim();
  if (!trimmed) throw Object.assign(new Error("Household name is required"), { status: 400 });

  const { data: existing } = await sb
    .from("family_households")
    .select("id")
    .eq("owner_user_id", userId)
    .limit(1);
  if (existing?.length) {
    throw Object.assign(new Error("You already own a household. Manage members from Family Workspace."), {
      status: 409,
    });
  }

  // DB RPC re-checks Elite entitlement and creates owner membership atomically.
  const { data, error } = await sb.rpc("create_family_household", { p_name: trimmed });
  if (error) {
    const msg = error.message || "";
    if (/already own a household|duplicate|23505/i.test(msg)) {
      throw Object.assign(new Error("You already own a household. Manage members from Family Workspace."), {
        status: 409,
      });
    }
    if (/Elite membership required/i.test(msg)) {
      throw Object.assign(new Error(msg), { status: 403 });
    }
    throwFamilyHouseholdDbError(msg);
  }
  if (!data) throw Object.assign(new Error("Household create failed"), { status: 500 });
  void userId;
  return mapHousehold(data as never);
}

export async function listHouseholdsForUser(sb: Sb, userId: string): Promise<FamilyHousehold[]> {
  const { data: memberships, error } = await sb
    .from("family_household_members")
    .select("household_id")
    .eq("user_id", userId)
    .eq("status", "active");
  if (error) throwFamilyHouseholdDbError(error.message);
  const ids = (memberships ?? []).map((m) => String((m as { household_id: string }).household_id));
  if (!ids.length) return [];
  const { data, error: hErr } = await sb.from("family_households").select("*").in("id", ids);
  if (hErr) throwFamilyHouseholdDbError(hErr.message);
  return (data ?? []).map((r) => mapHousehold(r as never));
}

export async function listMembers(sb: Sb, householdId: string): Promise<FamilyHouseholdMember[]> {
  const { data, error } = await sb
    .from("family_household_members")
    .select("*")
    .eq("household_id", householdId)
    .eq("status", "active")
    .order("joined_at", { ascending: true });
  if (error) throwFamilyHouseholdDbError(error.message);
  return (data ?? []).map((r) => mapMember(r as never));
}

/**
 * Attach display name / avatar / email for household members only.
 * Uses service role against `user_profiles` + Auth Admin for the member user IDs —
 * never invents names and never queries unrelated users.
 */
export async function enrichHouseholdMembers(
  members: FamilyHouseholdMember[],
): Promise<FamilyHouseholdMember[]> {
  if (!members.length) return members;
  const admin = createSupabaseServiceRoleClient();
  if (!admin) return members;

  const ids = [...new Set(members.map((m) => m.userId))];
  const profileById = new Map<string, { full_name: string | null; avatar_url: string | null }>();

  const { data: profiles } = await admin
    .from("user_profiles")
    .select("id, full_name, avatar_url")
    .in("id", ids);
  for (const row of profiles ?? []) {
    const id = String((row as { id: string }).id);
    profileById.set(id, {
      full_name: typeof (row as { full_name?: string | null }).full_name === "string"
        ? (row as { full_name: string }).full_name
        : null,
      avatar_url: typeof (row as { avatar_url?: string | null }).avatar_url === "string"
        ? (row as { avatar_url: string }).avatar_url
        : null,
    });
  }

  const enriched = await Promise.all(
    members.map(async (m) => {
      const profile = profileById.get(m.userId);
      let displayName = profile?.full_name?.trim() || null;
      let avatarUrl = sanitizeAvatarForClientMirror(profile?.avatar_url ?? null);
      let email = m.email?.trim().toLowerCase() || null;

      if (!displayName || !email || !avatarUrl) {
        try {
          const { data } = await admin.auth.admin.getUserById(m.userId);
          const u = data.user;
          if (u) {
            if (!email) email = (u.email ?? "").trim().toLowerCase() || null;
            if (!displayName) {
              const meta = u.user_metadata as Record<string, unknown> | undefined;
              const fromMeta =
                (typeof meta?.full_name === "string" && meta.full_name.trim()) ||
                (typeof meta?.name === "string" && meta.name.trim()) ||
                "";
              displayName = fromMeta || null;
            }
            if (!avatarUrl) {
              const meta = u.user_metadata as Record<string, unknown> | undefined;
              const metaAvatar =
                (typeof meta?.avatar_url === "string" && meta.avatar_url) ||
                (typeof meta?.picture === "string" && meta.picture) ||
                null;
              avatarUrl = sanitizeAvatarForClientMirror(metaAvatar);
            }
          }
        } catch {
          /* leave fields null — UI falls back to initials / generic label */
        }
      }

      return { ...m, displayName, email, avatarUrl };
    }),
  );

  return enriched;
}

export async function createInvitation(
  sb: Sb,
  input: { householdId: string; ownerUserId: string; ownerEmail: string; email: string; origin?: string },
): Promise<{ invitation: FamilyHouseholdInvitation; acceptUrl: string; emailSent: boolean; emailError?: string }> {
  await assertOwnerElite(sb, input.ownerUserId);
  await assertHouseholdManage(sb, input.householdId);
  const household = await requireOwnedHousehold(sb, input.householdId, input.ownerUserId);
  const email = normalizeInviteEmail(input.email);
  if (!isValidInviteEmail(email)) throw Object.assign(new Error("Invalid invitation email"), { status: 400 });
  if (email === input.ownerEmail) {
    throw Object.assign(new Error("You cannot invite your own account"), { status: 400 });
  }

  const { raw, hash } = generateInviteToken();
  const expiresAt = new Date(Date.now() + FAMILY_INVITE_TTL_MS).toISOString();
  const admin = requireServiceRole();
  const { data, error } = await admin
    .from("family_household_invitations")
    .insert({
      household_id: input.householdId,
      email,
      invited_by: input.ownerUserId,
      token_hash: hash,
      status: "pending",
      expires_at: expiresAt,
    })
    .select("id,household_id,email,invited_by,status,expires_at,accepted_by,accepted_at,revoked_at,created_at")
    .single();
  if (error) throwFamilyHouseholdDbError(error.message);
  void sb;

  const acceptUrl = buildFamilyInviteAcceptUrl(raw, input.origin);
  let emailSent = false;
  let emailError: string | undefined;
  if (isResendApiKeyConfigured()) {
    const built = buildFamilyInviteEmail({
      householdName: household.name,
      inviterLabel: input.ownerEmail,
      acceptUrl,
      expiresAtIso: expiresAt,
    });
    const res = await sendEmailViaResend({
      from: resolveResendFromAddress(),
      to: [email],
      subject: built.subject,
      html: built.html,
      text: built.text,
    });
    emailSent = res.ok;
    if (!res.ok) emailError = res.message;
  } else {
    emailError = "RESEND_API_KEY is not configured";
  }

  return { invitation: mapInvite(data as never), acceptUrl, emailSent, emailError };
}

export async function acceptInvitation(
  userClient: Sb,
  input: { rawToken: string; userId: string; userEmail: string },
): Promise<{ householdId: string }> {
  void input.userId;
  void input.userEmail;
  const hash = hashInviteToken(input.rawToken);
  const { data: authData, error: authError } = await userClient.auth.getUser();
  if (authError || !authData.user || authData.user.id !== input.userId) {
    throw Object.assign(new Error("Unauthorized"), { status: 401 });
  }
  if ((authData.user.email ?? "").trim().toLowerCase() !== input.userEmail) {
    throw Object.assign(new Error("Sign in with the invited email address to accept"), { status: 403 });
  }
  if (!authData.user.email_confirmed_at) {
    throw Object.assign(new Error("Verify your email before accepting an invitation"), { status: 403 });
  }
  // Atomic DB RPC: verified email, expiry, pending status, FOR UPDATE, single-use consume.
  const { data, error } = await userClient.rpc("accept_family_household_invitation", {
    p_token_hash: hash,
  });
  if (error) {
    const msg = error.message || "";
    if (/not found|P0002/i.test(msg)) throw Object.assign(new Error("Invitation not found"), { status: 404 });
    if (/expired/i.test(msg)) throw Object.assign(new Error("Invitation expired"), { status: 410 });
    if (/Verified email/i.test(msg)) {
      throw Object.assign(new Error("Verify your email before accepting an invitation"), { status: 403 });
    }
    if (/invited email/i.test(msg)) {
      throw Object.assign(new Error("Sign in with the invited email address to accept"), { status: 403 });
    }
    if (/revoked/i.test(msg)) throw Object.assign(new Error("Invitation was revoked"), { status: 409 });
    if (/already consumed|Invitation is /i.test(msg)) {
      throw Object.assign(new Error(msg.includes("Invitation is") ? msg : "Invitation already used"), {
        status: 409,
      });
    }
    throwFamilyHouseholdDbError(msg);
  }
  const payload =
    data && typeof data === "object"
      ? (data as { ok?: boolean; code?: string; householdId?: string })
      : null;
  if (payload?.ok === false && payload.code === "expired") {
    throw Object.assign(new Error("Invitation expired"), { status: 410 });
  }
  if (!payload?.ok || !payload.householdId) throw Object.assign(new Error("Accept failed"), { status: 500 });
  return { householdId: String(payload.householdId) };
}

export async function revokeInvitation(sb: Sb, householdId: string, inviteId: string, ownerUserId: string) {
  await assertHouseholdManage(sb, householdId);
  await requireOwnedHousehold(sb, householdId, ownerUserId);
  const admin = requireServiceRole();
  const { data, error } = await admin
    .from("family_household_invitations")
    .update({ status: "revoked", revoked_at: new Date().toISOString() })
    .eq("id", inviteId)
    .eq("household_id", householdId)
    .eq("status", "pending")
    .select("id")
    .maybeSingle();
  if (error) throwFamilyHouseholdDbError(error.message);
  if (!data) {
    throw Object.assign(
      new Error("Invitation is no longer pending"),
      { status: 409 },
    );
  }
}

export async function removeMember(sb: Sb, householdId: string, memberId: string, ownerUserId: string) {
  await requireOwnedHousehold(sb, householdId, ownerUserId);
  const { data: member, error } = await sb
    .from("family_household_members")
    .select("*")
    .eq("id", memberId)
    .eq("household_id", householdId)
    .maybeSingle();
  if (error) throwFamilyHouseholdDbError(error.message);
  if (!member) throw Object.assign(new Error("Member not found"), { status: 404 });
  if (member.role === "owner" || member.user_id === ownerUserId) {
    throw Object.assign(new Error("Cannot remove the household owner"), { status: 400 });
  }
  const admin = requireServiceRole();
  const { error: upErr } = await admin
    .from("family_household_members")
    .update({ status: "removed", removed_at: new Date().toISOString() })
    .eq("id", memberId);
  if (upErr) throwFamilyHouseholdDbError(upErr.message);
}

export async function leaveHousehold(sb: Sb, householdId: string, userId: string) {
  const membership = await getActiveMembership(sb, householdId, userId);
  if (!membership) throw Object.assign(new Error("Not a household member"), { status: 404 });
  if (membership.role === "owner") {
    throw Object.assign(new Error("Owners cannot leave — transfer ownership or delete the household"), {
      status: 400,
    });
  }
  void userId;
  const { error } = await sb.rpc("leave_family_household", { p_household_id: householdId });
  if (error) throwFamilyHouseholdDbError(error.message);
}

async function requireOwnedHousehold(sb: Sb, householdId: string, ownerUserId: string): Promise<FamilyHousehold> {
  const { data, error } = await sb.from("family_households").select("*").eq("id", householdId).maybeSingle();
  if (error) throwFamilyHouseholdDbError(error.message);
  if (!data) throw Object.assign(new Error("Household not found"), { status: 404 });
  if (String(data.owner_user_id) !== ownerUserId) {
    throw Object.assign(new Error("Only the household owner can perform this action"), { status: 403 });
  }
  return mapHousehold(data as never);
}

export async function shareReminderWithHousehold(
  sb: Sb,
  input: {
    userId: string;
    reminderId: string;
    householdId: string;
    canEdit?: boolean;
    canMarkPaid?: boolean;
    autoNotifyFamily?: boolean;
  },
): Promise<FamilyReminderShare> {
  await assertOwnerElite(sb, input.userId);
  await assertHouseholdManage(sb, input.householdId);
  await requireOwnedHousehold(sb, input.householdId, input.userId);

  const { data: reminder, error: rErr } = await sb
    .from("scheduled_reminders")
    .select("id,user_id")
    .eq("id", input.reminderId)
    .eq("user_id", input.userId)
    .maybeSingle();
  if (rErr) throwFamilyHouseholdDbError(rErr.message);
  if (!reminder) throw Object.assign(new Error("Reminder not found"), { status: 404 });

  const admin = requireServiceRole();
  const { data: existing } = await admin
    .from("family_reminder_shares")
    .select("*")
    .eq("reminder_id", input.reminderId)
    .eq("household_id", input.householdId)
    .maybeSingle();

  if (existing) {
    const { data, error } = await admin
      .from("family_reminder_shares")
      .update({
        revoked_at: null,
        can_edit: input.canEdit === true,
        can_mark_paid: input.canMarkPaid !== false,
        auto_notify_family: input.autoNotifyFamily === true,
        shared_at: new Date().toISOString(),
      })
      .eq("id", existing.id)
      .select("*")
      .single();
    if (error) throwFamilyHouseholdDbError(error.message);


    return mapShare(data as never);
  }

  const { data, error } = await admin
    .from("family_reminder_shares")
    .insert({
      reminder_id: input.reminderId,
      household_id: input.householdId,
      shared_by: input.userId,
      can_edit: input.canEdit === true,
      can_mark_paid: input.canMarkPaid !== false,
      auto_notify_family: input.autoNotifyFamily === true,
    })
    .select("*")
    .single();
  if (error) throwFamilyHouseholdDbError(error.message);


  return mapShare(data as never);
}

export async function revokeReminderShare(
  sb: Sb,
  input: { userId: string; householdId: string; shareId: string },
): Promise<void> {
  await assertHouseholdManage(sb, input.householdId);
  await requireOwnedHousehold(sb, input.householdId, input.userId);
  const admin = requireServiceRole();
  const { data: share, error } = await admin
    .from("family_reminder_shares")
    .select("*")
    .eq("id", input.shareId)
    .eq("household_id", input.householdId)
    .maybeSingle();
  if (error) throwFamilyHouseholdDbError(error.message);
  if (!share) throw Object.assign(new Error("Share not found"), { status: 404 });

  const { error: upErr } = await admin
    .from("family_reminder_shares")
    .update({ revoked_at: new Date().toISOString() })
    .eq("id", input.shareId);
  if (upErr) throwFamilyHouseholdDbError(upErr.message);


}

async function loadShareableRows(sb: Sb, householdId: string): Promise<ShareableReminderRow[]> {
  const { data: shares, error } = await sb
    .from("family_reminder_shares")
    .select("*")
    .eq("household_id", householdId)
    .is("revoked_at", null);
  if (error) throwFamilyHouseholdDbError(error.message);
  if (!shares?.length) return [];

  const reminderIds = shares.map((s) => String((s as { reminder_id: string }).reminder_id));
  const { data: reminders, error: rErr } = await sb
    .from("scheduled_reminders")
    .select("*")
    .in("id", reminderIds)
    .eq("is_completed", false);
  if (rErr) throwFamilyHouseholdDbError(rErr.message);

  const byId = new Map((reminders ?? []).map((r) => [String((r as { id: string }).id), r as Record<string, unknown>]));
  const out: ShareableReminderRow[] = [];
  for (const s of shares) {
    const share = s as Record<string, unknown>;
    const rem = byId.get(String(share.reminder_id));
    if (!rem) continue;
    if (rem.is_archived === true) continue;
    const amt = rem.amount;
    const amountNpr =
      amt == null || amt === ""
        ? null
        : typeof amt === "number"
          ? Math.round(amt)
          : Math.round(Number.parseFloat(String(amt)));
    out.push({
      shareId: String(share.id),
      reminderId: String(rem.id),
      title: String(rem.title),
      amountNpr: amountNpr != null && Number.isFinite(amountNpr) ? Math.max(0, amountNpr) : null,
      dueDate: String(rem.due_date),
      dueTime: normalizeDueTime(String(rem.due_time ?? "09:00")),
      timezone: String(rem.timezone || "Asia/Kathmandu"),
      repeatFrequency: String(rem.repeat_frequency || "monthly"),
      isCompleted: rem.is_completed === true,
      isArchived: rem.is_archived === true,
      canEdit: share.can_edit === true,
      canMarkPaid: share.can_mark_paid !== false,
      autoNotifyFamily: share.auto_notify_family === true,
      ownerUserId: String(rem.user_id),
    });
  }
  return out;
}

export async function listSharedRemindersForMember(
  sb: Sb,
  householdId: string,
  userId: string,
  yellowWindowDays = 60,
): Promise<FamilyNotifyPreview["reminders"]> {
  const windowDays = Math.min(60, Math.max(1, Math.round(yellowWindowDays)));
  const membership = await getActiveMembership(sb, householdId, userId);
  if (!membership || !membership.canViewShared) {
    throw Object.assign(new Error("Not authorized to view shared reminders"), { status: 403 });
  }
  const rows = await loadShareableRows(sb, householdId);
  // Board view: all active explicitly shared reminders. Yellow Window applies to notify only.
  return rows
    .filter((r) => !r.isCompleted && !r.isArchived)
    .map((r) => {
      const inWindow = filterRemindersForFamilyPing([r], { yellowWindowDays: windowDays })[0];
      if (inWindow) return inWindow;
      return {
        shareId: r.shareId,
        reminderId: r.reminderId,
        title: r.title,
        amountNpr: r.amountNpr,
        dueDate: r.dueDate,
        dueTime: r.dueTime,
        timezone: r.timezone,
        repeatFrequency: r.repeatFrequency,
        paymentStatus: "scheduled" as const,
        canEdit: r.canEdit,
        canMarkPaid: r.canMarkPaid,
        autoNotifyFamily: r.autoNotifyFamily,
        ownerUserId: r.ownerUserId,
      };
    })
    .sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.title.localeCompare(b.title));
}

async function resolveRecipientEmails(
  admin: Sb,
  members: FamilyHouseholdMember[],
): Promise<Array<{ userId: string; email: string; displayName: string | null }>> {
  const out: Array<{ userId: string; email: string; displayName: string | null }> = [];
  for (const m of members) {
    if (!m.canViewShared) continue;
    try {
      const { data } = await admin.auth.admin.getUserById(m.userId);
      const email = (data.user?.email ?? "").trim().toLowerCase();
      if (!email) continue;
      const displayName =
        (data.user?.user_metadata?.full_name as string | undefined) ||
        (data.user?.user_metadata?.name as string | undefined) ||
        null;
      out.push({ userId: m.userId, email, displayName });
    } catch {
      /* skip unresolved */
    }
  }
  return out;
}

export async function buildNotifyPreview(
  sb: Sb,
  input: { householdId: string; actorUserId: string; yellowWindowDays: number },
): Promise<FamilyNotifyPreview> {
  const membership = await getActiveMembership(sb, input.householdId, input.actorUserId);
  if (!membership) throw Object.assign(new Error("Not a household member"), { status: 403 });
  if (!(membership.canPing || membership.role === "owner")) {
    throw Object.assign(new Error("You do not have permission to notify family members"), { status: 403 });
  }
  if (membership.role === "owner") await assertOwnerElite(sb, input.actorUserId);

  const { data: household, error } = await sb
    .from("family_households")
    .select("*")
    .eq("id", input.householdId)
    .single();
  if (error) throwFamilyHouseholdDbError(error.message);

  const members = await listMembers(sb, input.householdId);
  const admin = createSupabaseServiceRoleClient();
  if (!admin) throw Object.assign(new Error("Server misconfigured"), { status: 503 });

  const recipients = (await resolveRecipientEmails(admin, members)).filter((r) => r.userId !== input.actorUserId);
  const rows = await loadShareableRows(sb, input.householdId);
  const reminders = filterRemindersForFamilyPing(rows, { yellowWindowDays: input.yellowWindowDays });
  const cooldownRemainingSeconds = await pingCooldownRemaining(sb, input.householdId, input.actorUserId);

  return {
    householdId: input.householdId,
    householdName: String(household.name),
    recipients,
    reminders,
    totalUpcomingNpr: sumUpcomingAmountsNpr(reminders),
    overdueCount: reminders.filter((r) => r.paymentStatus === "overdue").length,
    upcomingCount: reminders.filter((r) => r.paymentStatus === "upcoming").length,
    yellowWindowDays: input.yellowWindowDays,
    cooldownRemainingSeconds,
  };
}

async function pingCooldownRemaining(sb: Sb, householdId: string, actorUserId: string): Promise<number> {
  const since = new Date(Date.now() - FAMILY_PING_COOLDOWN_SECONDS * 1000).toISOString();
  const { data } = await sb
    .from("family_ping_batches")
    .select("created_at")
    .eq("household_id", householdId)
    .eq("actor_user_id", actorUserId)
    .eq("status", "completed")
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(1);
  if (!data?.length) return 0;
  const created = new Date(String(data[0].created_at)).getTime();
  const remaining = FAMILY_PING_COOLDOWN_SECONDS - Math.floor((Date.now() - created) / 1000);
  return Math.max(0, remaining);
}

export async function sendFamilyNotify(
  sb: Sb,
  input: {
    householdId: string;
    actorUserId: string;
    actorEmail: string;
    yellowWindowDays: number;
    idempotencyKey: string;
    origin?: string;
  },
): Promise<FamilyNotifyDeliveryResult> {
  const key = input.idempotencyKey.trim().slice(0, 128);
  if (!/^[A-Za-z0-9_.:-]{8,128}$/.test(key)) {
    throw Object.assign(new Error("idempotencyKey is invalid"), { status: 400 });
  }

  const { data: authData, error: authError } = await sb.auth.getUser();
  if (authError || !authData.user || authData.user.id !== input.actorUserId) {
    throw Object.assign(new Error("Unauthorized"), { status: 401 });
  }
  const actorEmail = (authData.user.email ?? "").trim().toLowerCase();
  if (!actorEmail || actorEmail !== input.actorEmail.trim().toLowerCase()) {
    throw Object.assign(new Error("Unauthorized"), { status: 401 });
  }

  const membership = await getActiveMembership(sb, input.householdId, authData.user.id);
  if (!membership) throw Object.assign(new Error("Not a household member"), { status: 403 });
  if (!(membership.canPing || membership.role === "owner")) {
    throw Object.assign(new Error("You do not have permission to notify family members"), { status: 403 });
  }
  await assertHouseholdManage(sb, input.householdId);
  if (membership.role === "owner") await assertOwnerElite(sb, authData.user.id);

  const adminEarly = requireServiceRole();

  const preview = await buildNotifyPreview(sb, {
    householdId: input.householdId,
    actorUserId: input.actorUserId,
    yellowWindowDays: input.yellowWindowDays,
  });

  if (!preview.reminders.length) {
    return {
      ok: false,
      inAppSent: 0,
      emailSent: 0,
      emailFailed: 0,
      skipped: 0,
      error: "No overdue or upcoming shared reminders within the Yellow Window",
    };
  }
  if (!preview.recipients.length) {
    return {
      ok: false,
      inAppSent: 0,
      emailSent: 0,
      emailFailed: 0,
      skipped: 0,
      error: "No eligible family recipients (invite members first)",
    };
  }

  // Atomic DB claim after authz/preview: advisory lock + cooldown + hourly cap + idempotency.
  const { data: claimRaw, error: claimErr } = await adminEarly.rpc("claim_family_ping_batch", {
    p_household_id: input.householdId,
    p_actor_user_id: authData.user.id,
    p_idempotency_key: key,
  });
  if (claimErr) throwFamilyHouseholdDbError(claimErr.message);
  const claim = (claimRaw ?? {}) as {
    status?: string;
    batchId?: string;
    inAppSent?: number;
    emailSent?: number;
    emailFailed?: number;
    summary?: Record<string, unknown>;
    error?: string;
  };
  if (claim.status === "duplicate") {
    return {
      ok: true,
      batchId: claim.batchId ? String(claim.batchId) : undefined,
      inAppSent: Number(claim.inAppSent ?? 0),
      emailSent: Number(claim.emailSent ?? 0),
      emailFailed: Number(claim.emailFailed ?? 0),
      skipped: Number(claim.summary?.skipped ?? 0),
    };
  }
  if (claim.status === "rate_limited") {
    return {
      ok: false,
      rateLimited: true,
      batchId: claim.batchId ? String(claim.batchId) : undefined,
      inAppSent: 0,
      emailSent: 0,
      emailFailed: 0,
      skipped: 0,
      error: claim.error || "Rate limited",
    };
  }
  if (claim.status === "in_progress") {
    return {
      ok: false,
      inAppSent: 0,
      emailSent: 0,
      emailFailed: 0,
      skipped: 0,
      error: "Notify already in progress for this request",
    };
  }
  if (claim.status !== "claimed" || !claim.batchId) {
    throw Object.assign(new Error("Could not claim notify batch"), { status: 500 });
  }
  const claimedBatchId = String(claim.batchId);

  const admin = adminEarly;
  try {

  const workspaceUrl = buildFamilyWorkspaceUrl(input.householdId, input.origin);
  const emailBuilt = buildFamilyPingEmail({
    householdName: preview.householdName,
    actorLabel: input.actorEmail,
    reminders: preview.reminders,
    totalUpcomingNpr: preview.totalUpcomingNpr,
    workspaceUrl,
  });

  let inAppSent = 0;
  let emailSent = 0;
  let emailFailed = 0;
  let skipped = 0;
  const perRecipient: FamilyNotifyDeliveryResult["perRecipient"] = [];

  for (const recipient of preview.recipients) {
    const { data: notif, error: nErr } = await admin
      .from("family_notifications")
      .insert({
        household_id: input.householdId,
        recipient_user_id: recipient.userId,
        actor_user_id: input.actorUserId,
        kind: "family_ping",
        title: `${preview.householdName}: family payment board`,
        body: `${preview.overdueCount} overdue · ${preview.upcomingCount} upcoming · ${preview.totalUpcomingNpr.toLocaleString("en-IN")} NPR in shared reminders`,
        payload: {
          reminderIds: preview.reminders.map((r) => r.reminderId),
          workspaceUrl,
          totalUpcomingNpr: preview.totalUpcomingNpr,
        },
      })
      .select("*")
      .single();

    let inAppStatus: "sent" | "failed" = "sent";
    if (nErr || !notif) {
      inAppStatus = "failed";
      skipped += 1;
    } else {
      inAppSent += 1;
      await admin.from("family_notification_deliveries").upsert(
        {
          notification_id: notif.id,
          channel: "in_app",
          status: "sent",
          idempotency_key: `in_app:${key}:${recipient.userId}`,
          provider_message: "persisted",
        },
        { onConflict: "idempotency_key" },
      );
    }

    let emailStatus: "sent" | "failed" | "skipped" = "skipped";
    let detail: string | undefined;
    if (!isResendApiKeyConfigured()) {
      emailStatus = "skipped";
      detail = "RESEND_API_KEY missing";
      skipped += 1;
    } else if (inAppStatus === "failed" || !notif) {
      emailStatus = "skipped";
      detail = "in-app persist failed";
    } else {
      const send = await sendEmailViaResend({
        from: resolveResendFromAddress(),
        to: [recipient.email],
        subject: emailBuilt.subject,
        html: emailBuilt.html,
        text: emailBuilt.text,
      });
      if (send.ok) {
        emailStatus = "sent";
        emailSent += 1;
        await admin.from("family_notification_deliveries").upsert(
          {
            notification_id: notif.id,
            channel: "email",
            status: "sent",
            idempotency_key: `email:${key}:${recipient.userId}`,
            provider_message: send.id ? `resend:${send.id}` : "sent",
          },
          { onConflict: "idempotency_key" },
        );
      } else {
        emailStatus = "failed";
        emailFailed += 1;
        detail = send.message;
        await admin.from("family_notification_deliveries").upsert(
          {
            notification_id: notif.id,
            channel: "email",
            status: "failed",
            idempotency_key: `email:${key}:${recipient.userId}`,
            provider_message: send.message.slice(0, 2000),
          },
          { onConflict: "idempotency_key" },
        );
      }
    }

    perRecipient.push({
      userId: recipient.userId,
      email: recipient.email,
      inApp: inAppStatus,
      emailChannel: emailStatus,
      detail,
    });
  }

  const { data: batch, error: bErr } = await admin
    .from("family_ping_batches")
    .update({
      reminder_count: preview.reminders.length,
      recipient_count: preview.recipients.length,
      email_sent: emailSent,
      email_failed: emailFailed,
      in_app_sent: inAppSent,
      status: "completed",
      summary: {
        skipped,
        overdueCount: preview.overdueCount,
        upcomingCount: preview.upcomingCount,
        totalUpcomingNpr: preview.totalUpcomingNpr,
        yellowWindowDays: preview.yellowWindowDays,
      },
    })
    .eq("id", claimedBatchId)
    .eq("household_id", input.householdId)
    .eq("actor_user_id", authData.user.id)
    .eq("idempotency_key", key)
    .eq("status", "claimed")
    .select("*")
    .single();
  if (bErr) throwFamilyHouseholdDbError(bErr.message);

  return {
    ok: emailFailed === 0 || inAppSent > 0,
    batchId: batch ? String(batch.id) : claimedBatchId,
    inAppSent,
    emailSent,
    emailFailed,
    skipped,
    perRecipient,
  };
  } catch (error) {
    await adminEarly
      .from("family_ping_batches")
      .update({ status: "failed", summary: { error: "delivery_failed" } })
      .eq("id", claimedBatchId)
      .eq("household_id", input.householdId)
      .eq("actor_user_id", authData.user.id)
      .eq("status", "claimed");
    throw error;
  }
}

export async function markSharedReminderPaid(
  sb: Sb,
  input: { householdId: string; reminderId: string; actorUserId: string },
): Promise<{ dueDate: string; completed: boolean }> {
  const membership = await getActiveMembership(sb, input.householdId, input.actorUserId);
  if (!membership) throw Object.assign(new Error("Not a household member"), { status: 403 });
  await assertHouseholdManage(sb, input.householdId);

  const { data: share } = await sb
    .from("family_reminder_shares")
    .select("*")
    .eq("household_id", input.householdId)
    .eq("reminder_id", input.reminderId)
    .is("revoked_at", null)
    .maybeSingle();
  if (!share) throw Object.assign(new Error("Reminder is not shared with this household"), { status: 404 });

  const canMark =
    membership.role === "owner" ||
    (membership.canMarkPaid && share.can_mark_paid !== false) ||
    share.shared_by === input.actorUserId;
  if (!canMark) throw Object.assign(new Error("Not permitted to mark paid"), { status: 403 });

  const admin = createSupabaseServiceRoleClient();
  if (!admin) throw Object.assign(new Error("Server misconfigured"), { status: 503 });

  const { data: rem, error } = await admin
    .from("scheduled_reminders")
    .select("*")
    .eq("id", input.reminderId)
    .maybeSingle();
  if (error) throwFamilyHouseholdDbError(error.message);
  if (!rem) throw Object.assign(new Error("Reminder not found"), { status: 404 });

  const rf = String(rem.repeat_frequency);
  if (rf === "once") {
    const { error: upErr } = await admin
      .from("scheduled_reminders")
      .update({ is_completed: true, updated_at: new Date().toISOString() })
      .eq("id", input.reminderId);
    if (upErr) throwFamilyHouseholdDbError(upErr.message);
    return { dueDate: String(rem.due_date), completed: true };
  }

  const { nextDueAfterPaidYmd } = await import("@/lib/scheduled-reminders/schedule-logic");
  const nextDue = nextDueAfterPaidYmd(String(rem.due_date), rf as never);
  const { error: upErr } = await admin
    .from("scheduled_reminders")
    .update({ due_date: nextDue, updated_at: new Date().toISOString() })
    .eq("id", input.reminderId);
  if (upErr) throwFamilyHouseholdDbError(upErr.message);
  return { dueDate: nextDue, completed: false };
}
