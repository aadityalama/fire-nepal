/** User-facing copy when family tables are missing — keep migration filenames out of the UI. */
export const FAMILY_SCHEMA_UNAVAILABLE_USER_MESSAGE =
  "Family Reminders are temporarily unavailable. Please try again later.";

const FAMILY_SCHEMA_MIGRATION = "20261128120000_family_household_reminders.sql";

/** Detect missing-table / schema-cache errors from PostgREST or Postgres. */
export function isFamilyHouseholdSchemaMissingError(message: string): boolean {
  return /schema cache|does not exist|Could not find the table|relation .* does not exist|PGRST205/i.test(
    message,
  );
}

/**
 * Map DB errors for API clients. Schema-missing errors become a friendly unavailable
 * message; technical migration details are written only to administrator logs.
 */
export function formatFamilyHouseholdDbError(message: string): string {
  if (isFamilyHouseholdSchemaMissingError(message)) {
    console.error(
      `[family-household] schema unavailable — apply ${FAMILY_SCHEMA_MIGRATION} (admin only)`,
      { detail: message },
    );
    return FAMILY_SCHEMA_UNAVAILABLE_USER_MESSAGE;
  }
  return message;
}

/** Prefer 503 when family schema is not ready so clients can show retry-friendly UX. */
export function familyHouseholdErrorStatus(error: Error & { status?: number }): number {
  if (
    error.message === FAMILY_SCHEMA_UNAVAILABLE_USER_MESSAGE ||
    isFamilyHouseholdSchemaMissingError(error.message)
  ) {
    return 503;
  }
  if (error.status != null) return error.status;
  return 500;
}

/** Throw a mapped DB error with the correct HTTP status (503 for missing schema). */
export function throwFamilyHouseholdDbError(message: string, fallbackStatus = 500): never {
  const formatted = formatFamilyHouseholdDbError(message);
  const status = formatted === FAMILY_SCHEMA_UNAVAILABLE_USER_MESSAGE ? 503 : fallbackStatus;
  throw Object.assign(new Error(formatted), { status });
}
