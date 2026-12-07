import { NextResponse } from "next/server";
import { processAdminNewUserOutboxRetries } from "@/lib/admin-new-user-email/outbox";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/admin";

export const maxDuration = 60;
export const runtime = "nodejs";

/**
 * Fallback retry worker for registration emails (admin + welcome).
 * Initial delivery is immediate after FIRE Nepal ID persistence; this cron
 * only recovers failed / interrupted / deferred outbox rows.
 * Auth: Authorization: Bearer <CRON_SECRET> when CRON_SECRET is set.
 */
export async function GET(request: Request) {
  const secret = process.env.CRON_SECRET?.trim();
  if (secret) {
    const auth = request.headers.get("authorization");
    if (auth !== `Bearer ${secret}`) {
      return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
    }
  }

  const admin = createSupabaseServiceRoleClient();
  if (!admin) {
    return NextResponse.json(
      { ok: false, error: "SUPABASE_SERVICE_ROLE_KEY or NEXT_PUBLIC_SUPABASE_URL missing" },
      { status: 503 },
    );
  }

  try {
    const result = await processAdminNewUserOutboxRetries(admin, 25);
    return NextResponse.json({
      ok: true,
      ...result,
      mode: secret ? "authenticated" : "dev-open",
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "Cron failed";
    console.error("[cron/admin-new-user-emails]", msg);
    return NextResponse.json({ ok: false, error: msg }, { status: 500 });
  }
}
