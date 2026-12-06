import { NextResponse } from "next/server";
import {
  evaluatePasskeyStagingSideEffects,
  isPasskeyStagingSideEffectsBlocked,
} from "@/lib/passkey-staging-isolation";

/**
 * When Passkey staging isolation is active, cron must not run — including
 * manual curls with a valid CRON_SECRET. Production and other Previews are unchanged.
 */
export function blockedPasskeyStagingCronResponse(): NextResponse | null {
  if (!isPasskeyStagingSideEffectsBlocked()) return null;
  const { reason } = evaluatePasskeyStagingSideEffects();
  return NextResponse.json(
    {
      ok: false,
      error: "Cron disabled on Passkey staging (side-effect isolation).",
      code: "PASSKEY_STAGING_CRON_BLOCKED",
      reason,
    },
    { status: 403 },
  );
}
