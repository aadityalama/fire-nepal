import "server-only";

import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import {
  evaluateAal2StepUp,
  type SensitiveAction,
} from "@/lib/auth/require-aal2";
import type { MfaAssurance } from "@/lib/auth/mfa";

function asAalLevel(value: string | null | undefined): MfaAssurance["currentLevel"] {
  return value === "aal1" || value === "aal2" ? value : null;
}

/**
 * Server/API enforcement for sensitive operations.
 * Uses Auth `getAuthenticatorAssuranceLevel` on the validated cookie session —
 * never request params, localStorage, or client-supplied AAL flags.
 */
export async function requireAal2ForSensitiveApi(
  action: SensitiveAction,
): Promise<{ ok: true; userId: string } | NextResponse> {
  const supabase = await createServerSupabaseClient();
  const {
    data: { user },
    error: userErr,
  } = await supabase.auth.getUser();
  if (userErr || !user?.id) {
    return NextResponse.json({ error: "Unauthorized", action }, { status: 401 });
  }

  const { data, error } = await supabase.auth.mfa.getAuthenticatorAssuranceLevel();
  if (error) {
    return NextResponse.json(
      { error: "Could not verify authenticator assurance level", action, detail: error.message },
      { status: 403 },
    );
  }

  const aal: MfaAssurance = {
    currentLevel: asAalLevel(data.currentLevel),
    nextLevel: asAalLevel(data.nextLevel),
  };
  const gate = evaluateAal2StepUp(aal);
  if (gate.status === "ok") {
    return { ok: true, userId: user.id };
  }

  return NextResponse.json(
    {
      error: "AAL2 step-up required",
      code: "insufficient_aal",
      action,
      reason: gate.reason,
      currentLevel: aal.currentLevel,
      nextLevel: aal.nextLevel,
    },
    { status: 403 },
  );
}
