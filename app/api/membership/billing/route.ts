import { NextResponse } from "next/server";
import { fetchUserBillingHistory } from "@/lib/membership-billing/fetch-billing-history";
import type { BillingPaymentStatus } from "@/lib/membership-billing/types";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/admin";
import { createServerSupabaseClient } from "@/lib/supabase/server";

function parseStatus(raw: string | null): BillingPaymentStatus | null {
  if (
    raw === "paid" ||
    raw === "pending" ||
    raw === "failed" ||
    raw === "cancelled" ||
    raw === "refunded" ||
    raw === "verification_needed"
  ) {
    return raw;
  }
  return null;
}

/**
 * Authenticated subscription summary + lifetime payment history for the signed-in user only.
 * Uses service role filtered by session user id (revenue_events has no client write path).
 */
export async function GET(request: Request) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ error: "Supabase is not configured" }, { status: 503 });
  }

  try {
    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
      error: userErr,
    } = await supabase.auth.getUser();
    if (userErr || !user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const admin = createSupabaseServiceRoleClient();
    if (!admin) {
      return NextResponse.json({ error: "Service role is not configured" }, { status: 503 });
    }

    const url = new URL(request.url);
    const yearRaw = url.searchParams.get("year");
    const year = yearRaw && /^\d{4}$/.test(yearRaw) ? Number(yearRaw) : null;
    const planRaw = url.searchParams.get("plan");
    const plan = planRaw === "premium" || planRaw === "elite" ? planRaw : null;
    const status = parseStatus(url.searchParams.get("status"));

    const payload = await fetchUserBillingHistory(admin, user.id, { year, plan, status });
    return NextResponse.json(payload, {
      headers: { "Cache-Control": "no-store" },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Server error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
