export type FamilyHouseholdRole = "owner" | "member";
export type FamilyMemberStatus = "active" | "removed";
export type FamilyInviteStatus = "pending" | "accepted" | "expired" | "revoked";
export type FamilyNotificationKind =
  | "family_ping"
  | "share_granted"
  | "share_revoked"
  | "invite"
  | "member_update"
  | "other";
export type FamilyDeliveryChannel = "in_app" | "email";
export type FamilyDeliveryStatus = "queued" | "sent" | "failed" | "skipped";

export type FamilyHousehold = {
  id: string;
  name: string;
  ownerUserId: string;
  createdAt: string;
  updatedAt: string;
};

export type FamilyHouseholdMember = {
  id: string;
  householdId: string;
  userId: string;
  role: FamilyHouseholdRole;
  canViewShared: boolean;
  canEditShared: boolean;
  canMarkPaid: boolean;
  canPing: boolean;
  status: FamilyMemberStatus;
  joinedAt: string;
  removedAt: string | null;
  email?: string | null;
  displayName?: string | null;
  /** HTTPS profile photo when available; never invent placeholders. */
  avatarUrl?: string | null;
};

export type FamilyHouseholdInvitation = {
  id: string;
  householdId: string;
  email: string;
  invitedBy: string;
  status: FamilyInviteStatus;
  expiresAt: string;
  acceptedBy: string | null;
  acceptedAt: string | null;
  createdAt: string;
};

export type FamilyReminderShare = {
  id: string;
  reminderId: string;
  householdId: string;
  sharedBy: string;
  canEdit: boolean;
  canMarkPaid: boolean;
  autoNotifyFamily: boolean;
  sharedAt: string;
  revokedAt: string | null;
};

export type FamilySharedReminderView = {
  shareId: string;
  reminderId: string;
  title: string;
  amountNpr: number | null;
  dueDate: string;
  dueTime: string;
  timezone: string;
  repeatFrequency: string;
  paymentStatus: "upcoming" | "overdue" | "scheduled";
  canEdit: boolean;
  canMarkPaid: boolean;
  autoNotifyFamily: boolean;
  ownerUserId: string;
};

export type FamilyNotifyPreview = {
  householdId: string;
  householdName: string;
  recipients: Array<{ userId: string; email: string; displayName: string | null }>;
  reminders: FamilySharedReminderView[];
  totalUpcomingNpr: number;
  overdueCount: number;
  upcomingCount: number;
  yellowWindowDays: number;
  cooldownRemainingSeconds: number;
};

export type FamilyNotifyDeliveryResult = {
  ok: boolean;
  batchId?: string;
  inAppSent: number;
  emailSent: number;
  emailFailed: number;
  skipped: number;
  rateLimited?: boolean;
  error?: string;
  perRecipient?: Array<{
    userId: string;
    email: string;
    inApp: FamilyDeliveryStatus;
    emailChannel: FamilyDeliveryStatus;
    detail?: string;
  }>;
};

/** Default cooldown between manual family pings (seconds). */
export const FAMILY_PING_COOLDOWN_SECONDS = 15 * 60;

/** Max manual pings per actor per rolling hour. */
export const FAMILY_PING_MAX_PER_HOUR = 6;

/** Invitation TTL. */
export const FAMILY_INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;
