import type { BillingPurchaseType } from "@/lib/membership-billing/types";
import type { MembershipRequestPlan } from "@/lib/membership-payment";
import type { createSupabaseServiceRoleClient } from "@/lib/supabase/admin";

type AdminClient = NonNullable<ReturnType<typeof createSupabaseServiceRoleClient>>;

const RANK: Record<MembershipRequestPlan, number> = { premium: 1, elite: 2 };

/**
 * Decide purchase_type for a new verified ledger insert from prior paid history.
 */
export async function resolvePurchaseTypeForWrite(
  admin: AdminClient,
  userId: string,
  plan: MembershipRequestPlan,
): Promise<BillingPurchaseType> {
  const { data } = await admin
    .from("revenue_events")
    .select("plan_type, amount_npr, created_at")
    .eq("user_id", userId)
    .gt("amount_npr", 0)
    .order("created_at", { ascending: true })
    .limit(50);

  const priorPlans = (data ?? [])
    .map((r) => r.plan_type)
    .filter((p): p is MembershipRequestPlan => p === "premium" || p === "elite");

  if (priorPlans.length === 0) return "new_subscription";
  const last = priorPlans[priorPlans.length - 1]!;
  if (RANK[plan] > RANK[last]) return "upgrade";
  return "renewal";
}
