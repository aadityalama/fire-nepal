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

/**
 * Brief wait for FIRE Nepal ID after auth signup / profile insert.
 * Target: first delivery within 1–5s once the ID row commits.
 */
export const FIRE_NEPAL_ID_READY_TIMEOUT_MS = 4_000;
export const FIRE_NEPAL_ID_READY_POLL_MS = 200;

/** Cron fallback spacing while waiting for FIRE Nepal ID (not a hard eligibility window). */
export const AWAITING_FIRE_NEPAL_ID_RETRY_MS = 3_000;

/**
 * While welcome waits for email verification, park cron far out —
 * verification callbacks release the same pending row immediately.
 */
export const AWAITING_EMAIL_VERIFICATION_RETRY_MS = 6 * 60 * 60 * 1000;
