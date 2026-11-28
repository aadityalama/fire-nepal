import {
  familyHouseholdErrorStatus,
  formatFamilyHouseholdDbError,
} from "@/lib/family-household/db-errors";
import { NextResponse } from "next/server";

/** Map family-household thrown errors to JSON responses (503 when schema is unavailable). */
export function familyHouseholdApiError(e: unknown) {
  const err = e as Error & { status?: number };
  const raw = err.message || "Server error";
  const message = formatFamilyHouseholdDbError(raw);
  const status = familyHouseholdErrorStatus(
    Object.assign(new Error(message), { status: err.status, cause: raw }),
  );
  if (status >= 500) {
    console.error("[family-household] API error", { status, message, detail: raw });
  }
  return NextResponse.json({ ok: false, error: message }, { status });
}
