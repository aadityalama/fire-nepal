import type { SupabaseClient } from "@supabase/supabase-js";
import { fromZonedTime, toZonedTime } from "date-fns-tz";
import { endOfDay, endOfMonth, startOfDay, startOfMonth } from "date-fns";
import { deriveCanonicalMembership, parseMembershipPlan } from "@/lib/membership/canonical";
import type { Database } from "@/types/supabase-database";

const TZ = "Asia/Kathmandu";

export type CommunityGrowthStats = {
  totalRegisteredMembers: number;
  newMembersToday: number;
  newMembersThisMonth: number;
  totalFreeMembers: number;
  totalPremiumMembers: number;
  totalEliteMembers: number;
};

type ProfileStatRow = {
  id: string;
  created_at: string | null;
  membership_plan: string | null;
  membership_start: string | null;
  membership_expiry: string | null;
  membership_suspended_at?: string | null;
  membership_archived_at?: string | null;
};

function kathmanduBounds(now: Date): { todayStartUtc: Date; monthStartUtc: Date } {
  const zoned = toZonedTime(now, TZ);
  const todayStartLocal = startOfDay(zoned);
  const monthStartLocal = startOfMonth(zoned);
  return {
    todayStartUtc: fromZonedTime(todayStartLocal, TZ),
    monthStartUtc: fromZonedTime(monthStartLocal, TZ),
  };
}

/**
 * Live community growth counters from user_profiles + canonical membership access.
 * Expired / suspended / archived paid plans count as Free (accessPlan), never as active Premium/Elite.
 */
export async function fetchCommunityGrowthStats(
  admin: SupabaseClient<Database>,
  now: Date = new Date(),
): Promise<CommunityGrowthStats> {
  const empty: CommunityGrowthStats = {
    totalRegisteredMembers: 0,
    newMembersToday: 0,
    newMembersThisMonth: 0,
    totalFreeMembers: 0,
    totalPremiumMembers: 0,
    totalEliteMembers: 0,
  };

  const selectFull =
    "id, created_at, membership_plan, membership_start, membership_expiry, membership_suspended_at, membership_archived_at";
  const selectBase = "id, created_at, membership_plan, membership_start, membership_expiry";

  let rows: ProfileStatRow[] | null = null;
  {
    const full = await admin.from("user_profiles").select(selectFull);
    if (!full.error) {
      rows = (full.data ?? []) as ProfileStatRow[];
    } else {
      const base = await admin.from("user_profiles").select(selectBase);
      if (base.error) return empty;
      rows = (base.data ?? []) as ProfileStatRow[];
    }
  }

  const { todayStartUtc, monthStartUtc } = kathmanduBounds(now);
  let newMembersToday = 0;
  let newMembersThisMonth = 0;
  let totalFreeMembers = 0;
  let totalPremiumMembers = 0;
  let totalEliteMembers = 0;

  for (const row of rows) {
    const created = row.created_at ? new Date(row.created_at) : null;
    if (created && !Number.isNaN(created.getTime())) {
      if (created >= todayStartUtc) newMembersToday += 1;
      if (created >= monthStartUtc) newMembersThisMonth += 1;
    }

    const canonical = deriveCanonicalMembership(
      {
        id: row.id,
        membership_plan: parseMembershipPlan(row.membership_plan) ? row.membership_plan : "free",
        membership_start: row.membership_start,
        membership_expiry: row.membership_expiry,
        membership_suspended_at: row.membership_suspended_at ?? null,
        membership_archived_at: row.membership_archived_at ?? null,
      },
      row.id,
      now,
    );

    if (canonical.accessPlan === "elite") totalEliteMembers += 1;
    else if (canonical.accessPlan === "premium") totalPremiumMembers += 1;
    else totalFreeMembers += 1;
  }

  return {
    totalRegisteredMembers: rows.length,
    newMembersToday,
    newMembersThisMonth,
    totalFreeMembers,
    totalPremiumMembers,
    totalEliteMembers,
  };
}

/** Exported for unit tests (bounds helpers). */
export function __communityStatsBoundsForTests(now: Date): {
  todayStartUtc: Date;
  monthStartUtc: Date;
  todayEndLocal: Date;
  monthEndLocal: Date;
} {
  const zoned = toZonedTime(now, TZ);
  return {
    todayStartUtc: fromZonedTime(startOfDay(zoned), TZ),
    monthStartUtc: fromZonedTime(startOfMonth(zoned), TZ),
    todayEndLocal: endOfDay(zoned),
    monthEndLocal: endOfMonth(zoned),
  };
}
