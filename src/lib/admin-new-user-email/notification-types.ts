export const REGISTRATION_NOTIFICATION_TYPES = ["admin_new_member", "user_welcome"] as const;

export type RegistrationNotificationType = (typeof REGISTRATION_NOTIFICATION_TYPES)[number];

export function isRegistrationNotificationType(value: unknown): value is RegistrationNotificationType {
  return value === "admin_new_member" || value === "user_welcome";
}

export function registrationNotificationIdempotencyKey(
  type: RegistrationNotificationType,
  userId: string,
): string {
  const id = userId.trim();
  return type === "admin_new_member" ? `admin-new-member:${id}` : `user-welcome:${id}`;
}

/** Max age for first-time enqueue (not historical backfill). Processing may continue afterward. */
export const REGISTRATION_ENQUEUE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
