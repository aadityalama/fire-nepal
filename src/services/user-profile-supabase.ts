import type { SupabaseClient } from "@supabase/supabase-js";
import { mapUserProfileRowToMemberCard, type MemberCardData } from "@/lib/member-card-profile";
import {
  formatPremiumPhoneDisplay,
  type PremiumMemberProfileFields,
  type RiskProfile,
} from "@/lib/fire-premium-profile";
import { planOrFree } from "@/lib/member-card-profile";
import { isDataImageUrl, sanitizeAvatarUrlForProfileWrite } from "@/lib/profile-avatar";
import type { Database } from "@/types/supabase-database";

type Client = SupabaseClient<Database>;
type UserProfileRow = Database["public"]["Tables"]["user_profiles"]["Row"];

const CURRENCIES = new Set(["NPR", "KRW", "USD"]);
const RISK_PROFILES = new Set<RiskProfile>(["conservative", "balanced", "growth", "aggressive"]);

export async function upsertUserProfileFields(
  client: Client,
  userId: string,
  fields: { full_name?: string | null; avatar_url?: string | null; preferred_currency?: "NPR" | "KRW" | "USD" },
): Promise<{ error: string | null }> {
  const { avatar_url: rawAvatar, ...rest } = fields;
  let avatar_url: string | null | undefined = rawAvatar;
  if (avatar_url !== undefined) {
    try {
      // Never write data: URLs into profiles going forward; leave undefined to skip column.
      if (avatar_url == null || avatar_url === "") {
        avatar_url = null;
      } else if (isDataImageUrl(avatar_url)) {
        return { error: "Profile photos must be uploaded to secure storage before saving." };
      } else {
        avatar_url = sanitizeAvatarUrlForProfileWrite(avatar_url);
      }
    } catch (e) {
      return { error: e instanceof Error ? e.message : "Invalid profile photo URL." };
    }
  }
  const { error } = await client.from("user_profiles").upsert(
    {
      id: userId,
      ...rest,
      ...(avatar_url !== undefined ? { avatar_url } : {}),
      updated_at: new Date().toISOString(),
    },
    { onConflict: "id" },
  );
  return { error: error?.message ?? null };
}

export async function fetchUserProfile(client: Client, userId: string) {
  const { data, error } = await client.from("user_profiles").select("*").eq("id", userId).maybeSingle();
  if (error) return null;
  return data;
}

function currencyOrDefault(value: string | null | undefined): PremiumMemberProfileFields["preferredCurrency"] {
  return CURRENCIES.has(value ?? "") ? (value as PremiumMemberProfileFields["preferredCurrency"]) : "NPR";
}

function riskOrDefault(value: string | null | undefined): RiskProfile {
  return RISK_PROFILES.has(value as RiskProfile) ? (value as RiskProfile) : "balanced";
}

export function mapUserProfileToPremiumFields(
  row: UserProfileRow | null,
): PremiumMemberProfileFields {
  const phoneFromParts =
    row?.phone_national_digits && row.phone_national_digits.trim()
      ? formatPremiumPhoneDisplay(row.phone_dial_code ?? "+977", row.phone_national_digits)
      : null;

  return {
    fireNepalId: row?.fire_nepal_id?.trim() ?? "",
    fullName: row?.full_name?.trim() ?? "",
    avatarDataUrl: row?.avatar_url ?? null,
    phoneDialCode: row?.phone_dial_code?.trim() || "+977",
    phoneNationalDigits: row?.phone_national_digits ?? "",
    country: row?.country ?? "",
    countryOfWork: row?.country_of_work ?? "",
    preferredCurrency: currencyOrDefault(row?.preferred_currency),
    fireGoalAmount: Number(row?.fire_goal ?? 0),
    monthlyInvestment: Number(row?.monthly_investment ?? 0),
    riskProfile: riskOrDefault(row?.risk_profile),
    membershipPlan: planOrFree(row?.membership_plan),
    membershipStart: row?.membership_start ?? null,
    membershipExpiry: row?.membership_expiry ?? null,
    email: row?.email?.trim().toLowerCase() ?? null,
    phone: row?.phone?.trim() || phoneFromParts,
  };
}

export async function getCurrentUserProfile(
  client: Client,
  userId: string,
): Promise<PremiumMemberProfileFields> {
  // Do not reuse fetchUserProfile here: it collapses select errors to null, which
  // previously triggered a conflicting insert and left My Profile on an endless
  // "Loading profile..." state.
  const { data: existing, error: selectError } = await client
    .from("user_profiles")
    .select("*")
    .eq("id", userId)
    .maybeSingle();
  if (selectError) throw new Error(selectError.message);
  if (existing) return mapUserProfileToPremiumFields(existing);

  const { data, error } = await client
    .from("user_profiles")
    .insert({ id: userId })
    .select("*")
    .single();

  if (error) throw new Error(error.message);
  return mapUserProfileToPremiumFields(data);
}

export async function saveCurrentUserProfile(
  client: Client,
  userId: string,
  fields: PremiumMemberProfileFields,
): Promise<PremiumMemberProfileFields> {
  // Preserve existing DB data URLs when the client did not change the photo.
  // New writes must be https:// storage URLs (upload API), never Base64.
  let avatar_url: string | null = fields.avatarDataUrl;
  if (avatar_url != null && avatar_url !== "") {
    if (isDataImageUrl(avatar_url)) {
      throw new Error("Profile photos must be uploaded to secure storage before saving.");
    }
    avatar_url = sanitizeAvatarUrlForProfileWrite(avatar_url);
  } else {
    avatar_url = null;
  }

  const { error } = await client.from("user_profiles").upsert(
    {
      id: userId,
      full_name: fields.fullName.trim() || null,
      avatar_url,
      phone_dial_code: fields.phoneDialCode,
      phone_national_digits: fields.phoneNationalDigits,
      country: fields.country.trim() || null,
      country_of_work: fields.countryOfWork.trim() || null,
      preferred_currency: fields.preferredCurrency,
      fire_goal: fields.fireGoalAmount || null,
      monthly_investment: fields.monthlyInvestment || null,
      risk_profile: fields.riskProfile,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "id" },
  );
  if (error) throw new Error(error.message);
  return getCurrentUserProfile(client, userId);
}

export async function getMemberCardProfile(client: Client, userId: string): Promise<MemberCardData> {
  const row = await fetchUserProfile(client, userId);
  if (!row) throw new Error("Profile not found.");
  return mapUserProfileRowToMemberCard(row);
}
