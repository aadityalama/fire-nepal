import type { CanonicalMembership } from "@/lib/membership/canonical";

/**
 * Proposed product rule: household owners who create households / invite / share /
 * ping need Elite accessPlan. Invited members do not need Elite for shared views.
 *
 * Production enablement should be confirmed by product. Override with:
 * FAMILY_REMINDERS_REQUIRE_ELITE=false|true
 */
export function familyReminderEliteOwnerRequired(): boolean {
  const v = process.env.FAMILY_REMINDERS_REQUIRE_ELITE?.trim().toLowerCase();
  if (v === "0" || v === "false" || v === "off") return false;
  if (v === "1" || v === "true" || v === "on") return true;
  return true;
}

export function ownerMayManageFamilyReminders(membership: CanonicalMembership): {
  allowed: boolean;
  reason?: string;
} {
  if (!familyReminderEliteOwnerRequired()) return { allowed: true };
  if (membership.accessPlan === "elite") return { allowed: true };
  return {
    allowed: false,
    reason:
      "Real Family Reminder sharing is an Elite household-owner feature. Upgrade to Elite or ask an Elite owner to invite you.",
  };
}

export function normalizeInviteEmail(email: string): string {
  return email.trim().toLowerCase();
}

export function isValidInviteEmail(email: string): boolean {
  const e = normalizeInviteEmail(email);
  return e.length >= 5 && e.includes("@") && !e.includes(" ");
}
