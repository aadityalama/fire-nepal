import "server-only";

import { PAYMENT_METHOD_LABEL, type MembershipPaymentMethod, type MembershipRequestPlan } from "@/lib/membership-payment";
import { deriveCatalogDiscountSnapshot } from "@/lib/membership-billing/catalog-pricing";
import { computeLifetimeTotals } from "@/lib/membership-billing/lifetime-totals";
import { derivePurchaseTypes } from "@/lib/membership-billing/purchase-type";
import { resolveReceiptNumber } from "@/lib/membership-billing/receipt-number";
import { reconcileMembershipRequests } from "@/lib/membership-billing/reconcile-requests";
import { MEMBERSHIP_STATUS_LABEL, mapRequestStatusToBillingStatus } from "@/lib/membership-billing/status-labels";
import type {
  BillingHistoryPayment,
  BillingHistoryResponse,
  BillingPaymentStatus,
  BillingPurchaseType,
} from "@/lib/membership-billing/types";
import { getMembershipByUserId } from "@/services/membership-service";
import type { createSupabaseServiceRoleClient } from "@/lib/supabase/admin";

type AdminClient = NonNullable<ReturnType<typeof createSupabaseServiceRoleClient>>;

const ANNUAL_DURATION = "Annual (12 months)";
const HISTORICAL_UNAVAILABLE =
  "Historical payment details are unavailable for some older membership records. Only verified ledger and payment-request evidence is shown.";

type RevenueRow = {
  id: string;
  user_id: string | null;
  amount_npr: number;
  kind: string;
  note: string | null;
  external_ref: string | null;
  created_at: string;
  membership_request_id: string | null;
  plan_type: "premium" | "elite" | null;
  payment_method: MembershipPaymentMethod | null;
  event_type: string | null;
  receipt_number?: string | null;
  currency?: string | null;
  payment_status?: string | null;
  purchase_type?: string | null;
  period_start?: string | null;
  period_end?: string | null;
  original_amount_npr?: number | null;
  discount_amount_npr?: number | null;
};

type RequestRow = {
  id: string;
  plan_type: MembershipRequestPlan;
  payment_method: MembershipPaymentMethod;
  amount_npr: number;
  reference: string | null;
  created_at: string;
  status: "pending" | "approved" | "rejected";
  reviewed_at: string | null;
};

export type BillingHistoryFilters = {
  year?: number | null;
  plan?: "premium" | "elite" | null;
  status?: BillingPaymentStatus | null;
};

function paymentMethodLabel(m: string | null | undefined): string | null {
  if (!m) return null;
  if (m === "khalti_qr" || m === "esewa_qr" || m === "global_ime_qr") {
    return PAYMENT_METHOD_LABEL[m];
  }
  return m;
}

function parsePlan(v: unknown): MembershipRequestPlan | null {
  return v === "premium" || v === "elite" ? v : null;
}

function parseStoredPurchaseType(v: unknown): BillingPurchaseType | null {
  return v === "new_subscription" || v === "renewal" || v === "upgrade" ? v : null;
}

function ledgerPaymentStatus(row: RevenueRow): BillingPaymentStatus {
  const stored = row.payment_status;
  if (stored === "paid" || stored === "pending" || stored === "failed" || stored === "cancelled" || stored === "refunded") {
    return stored;
  }
  const amount = Number(row.amount_npr) || 0;
  if (amount < 0) return "refunded";
  if (amount > 0) return "paid";
  // Zero-amount admin adjustments / complimentary notes are not paid transactions.
  return "cancelled";
}

function isComplimentaryZeroLedger(row: RevenueRow): boolean {
  const amount = Number(row.amount_npr) || 0;
  return amount === 0;
}

async function loadRevenueRows(admin: AdminClient, userId: string): Promise<RevenueRow[]> {
  const rich =
    "id, user_id, amount_npr, kind, note, external_ref, created_at, membership_request_id, plan_type, payment_method, event_type, receipt_number, currency, payment_status, purchase_type, period_start, period_end, original_amount_npr, discount_amount_npr";
  const base =
    "id, user_id, amount_npr, kind, note, external_ref, created_at, membership_request_id, plan_type, payment_method, event_type";

  const richRes = await admin
    .from("revenue_events")
    .select(rich)
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(500);

  if (!richRes.error) return (richRes.data ?? []) as RevenueRow[];

  const baseRes = await admin
    .from("revenue_events")
    .select(base)
    .eq("user_id", userId)
    .order("created_at", { ascending: false })
    .limit(500);

  if (baseRes.error) throw new Error(baseRes.error.message);
  return (baseRes.data ?? []) as RevenueRow[];
}

/**
 * Build the authenticated user's subscription summary + lifetime payment history
 * from verified `revenue_events` and their own `membership_requests`.
 * Approved requests that already have a ledger row are not duplicated.
 */
export async function fetchUserBillingHistory(
  admin: AdminClient,
  userId: string,
  filters: BillingHistoryFilters = {},
): Promise<BillingHistoryResponse> {
  const membership = await getMembershipByUserId(admin, userId);

  const [revenueRows, reqRes] = await Promise.all([
    loadRevenueRows(admin, userId),
    admin
      .from("membership_requests")
      .select("id, plan_type, payment_method, amount_npr, reference, created_at, status, reviewed_at")
      .eq("user_id", userId)
      .order("created_at", { ascending: false })
      .limit(200),
  ]);

  if (reqRes.error) throw new Error(reqRes.error.message);
  const requestRows = (reqRes.data ?? []) as RequestRow[];

  const requestById = new Map(requestRows.map((r) => [r.id, r]));
  const reconciliation = reconcileMembershipRequests(
    requestRows.map((r) => ({
      id: r.id,
      created_at: r.created_at,
      reviewed_at: r.reviewed_at,
      plan_type: r.plan_type,
      amount_npr: Number(r.amount_npr) || 0,
      reference: r.reference,
      status: r.status,
    })),
    revenueRows.map((r) => ({
      id: r.id,
      created_at: r.created_at,
      plan_type: parsePlan(r.plan_type),
      amount_npr: Number(r.amount_npr) || 0,
      membership_request_id: r.membership_request_id,
      external_ref: r.external_ref,
    })),
  );

  /** Request ids with a verified ledger link (FK or legacy external_ref). */
  const ledgerRequestIds = new Set<string>();
  for (const r of revenueRows) {
    if (r.membership_request_id) ledgerRequestIds.add(r.membership_request_id);
    const m = /^membership_request:(.+)$/.exec(r.external_ref?.trim() ?? "");
    if (m?.[1]) ledgerRequestIds.add(m[1]);
  }

  const payments: BillingHistoryPayment[] = [];

  for (const r of revenueRows) {
    if (isComplimentaryZeroLedger(r) && ledgerPaymentStatus(r) !== "refunded") {
      // Free / complimentary admin notes are not billed transactions.
      continue;
    }

    const amount = Number(r.amount_npr) || 0;
    const status = ledgerPaymentStatus(r);
    const plan = parsePlan(r.plan_type);
    const req = r.membership_request_id ? requestById.get(r.membership_request_id) : undefined;
    const currency = (r.currency?.trim() || "NPR").toUpperCase();
    const catalog = deriveCatalogDiscountSnapshot(plan, amount);
    const original =
      r.original_amount_npr != null && Number.isFinite(Number(r.original_amount_npr))
        ? Number(r.original_amount_npr)
        : catalog.originalAmount;
    const discount =
      r.discount_amount_npr != null && Number.isFinite(Number(r.discount_amount_npr))
        ? Number(r.discount_amount_npr)
        : catalog.discountAmount;

    const periodStart = r.period_start ?? null;
    const periodEnd = r.period_end ?? null;
    const periodMissing = !periodStart || !periodEnd;

    payments.push({
      id: `rev:${r.id}`,
      ledgerId: r.id,
      source: "revenue_ledger",
      transactionId: r.id,
      receiptNumber: status === "paid" && amount > 0 ? resolveReceiptNumber(r.receipt_number, r.id) : null,
      paymentDateIso: r.created_at,
      planPurchased: plan,
      subscriptionDurationLabel: plan ? ANNUAL_DURATION : null,
      periodStartIso: periodStart,
      periodEndIso: periodEnd,
      originalAmount: original,
      discountAmount: discount,
      amountPaid: amount,
      currency,
      paymentMethod: paymentMethodLabel(r.payment_method),
      paymentMethodRaw: r.payment_method,
      paymentReference: req?.reference ?? r.external_ref,
      status,
      purchaseType: parseStoredPurchaseType(r.purchase_type),
      receiptAvailable: status === "paid" && amount > 0,
      historicalEvidenceNote: periodMissing
        ? "Subscription period dates were not stored on this historical ledger row."
        : null,
    });
  }

  for (const r of requestRows) {
    // Prefer verified ledger for approved requests that were recorded.
    if (r.status === "approved" && ledgerRequestIds.has(r.id)) continue;

    const hasVerifiedLedgerLink = ledgerRequestIds.has(r.id);
    const status = mapRequestStatusToBillingStatus(r.status, hasVerifiedLedgerLink);
    const amount = Number(r.amount_npr) || 0;
    const catalog = deriveCatalogDiscountSnapshot(r.plan_type, amount);
    const recon = reconciliation.get(r.id);

    payments.push({
      id: `req:${r.id}`,
      ledgerId: null,
      source: "membership_request",
      transactionId: r.id,
      receiptNumber: null,
      paymentDateIso: r.reviewed_at || r.created_at,
      planPurchased: r.plan_type,
      subscriptionDurationLabel: ANNUAL_DURATION,
      periodStartIso: null,
      periodEndIso: null,
      originalAmount: catalog.originalAmount,
      discountAmount: catalog.discountAmount,
      amountPaid: amount,
      currency: "NPR",
      paymentMethod: paymentMethodLabel(r.payment_method),
      paymentMethodRaw: r.payment_method,
      paymentReference: r.reference,
      status,
      purchaseType: null,
      receiptAvailable: false,
      historicalEvidenceNote: recon?.note ?? null,
    });
  }

  const derivedTypes = derivePurchaseTypes(
    payments.map((p) => ({
      id: p.id,
      paymentDateIso: p.paymentDateIso,
      planPurchased: p.planPurchased,
      amountPaid: p.amountPaid,
      status: p.status,
    })),
  );

  for (const p of payments) {
    if (!p.purchaseType) {
      p.purchaseType = derivedTypes.get(p.id) ?? null;
    }
  }

  payments.sort((a, b) => b.paymentDateIso.localeCompare(a.paymentDateIso) || b.id.localeCompare(a.id));

  const lifetime = computeLifetimeTotals(
    payments.map((p) => ({
      amountPaid: p.amountPaid,
      currency: p.currency,
      status: p.status,
      paymentDateIso: p.paymentDateIso,
    })),
  );

  const years = [
    ...new Set(
      payments
        .map((p) => {
          const d = new Date(p.paymentDateIso);
          return Number.isNaN(d.getTime()) ? null : d.getUTCFullYear();
        })
        .filter((y): y is number => y != null),
    ),
  ].sort((a, b) => b - a);

  let filtered = payments;
  if (filters.year != null) {
    filtered = filtered.filter((p) => new Date(p.paymentDateIso).getUTCFullYear() === filters.year);
  }
  if (filters.plan === "premium" || filters.plan === "elite") {
    filtered = filtered.filter((p) => p.planPurchased === filters.plan);
  }
  if (filters.status) {
    filtered = filtered.filter((p) => p.status === filters.status);
  }

  const hasAnyEvidence = revenueRows.length > 0 || requestRows.length > 0;
  const remainingDays =
    membership.plan === "free"
      ? null
      : Number.isFinite(membership.daysRemaining)
        ? membership.daysRemaining
        : null;

  return {
    subscription: {
      membershipPlan: membership.plan,
      membershipStatus: membership.status,
      membershipStatusLabel: MEMBERSHIP_STATUS_LABEL[membership.status],
      subscriptionStartIso: membership.membershipStart,
      membershipExpiryIso: membership.membershipExpiry,
      remainingDays,
      billingCycle: membership.plan === "free" ? "—" : ANNUAL_DURATION,
      lastSuccessfulPaymentDateIso: lifetime.lastSuccessfulPaymentDateIso,
      lastSuccessfulPaymentAmount: lifetime.lastSuccessfulPaymentAmount,
      lastSuccessfulPaymentCurrency: lifetime.lastSuccessfulPaymentCurrency,
      lifetime,
      renewalOrUpgradeHref: "/dashboard/membership#membership-plan-selection",
      historicalPaymentsUnavailableMessage: hasAnyEvidence ? null : HISTORICAL_UNAVAILABLE,
    },
    payments: filtered,
    filters: {
      years,
      plans: ["premium", "elite"],
      statuses: ["paid", "pending", "failed", "cancelled", "refunded", "verification_needed"],
    },
    sourceOfTruth: {
      membership: "public.user_profiles",
      payments: "public.revenue_events + public.membership_requests",
    },
  };
}

/** Load one verified paid ledger row owned by userId for receipt generation. */
export async function fetchOwnedPaidLedgerForReceipt(
  admin: AdminClient,
  userId: string,
  ledgerId: string,
): Promise<{
  payment: BillingHistoryPayment;
  fullName: string;
  fireNepalId: string | null;
} | null> {
  const history = await fetchUserBillingHistory(admin, userId);
  const payment = history.payments.find(
    (p) => p.ledgerId === ledgerId && p.source === "revenue_ledger" && p.receiptAvailable && p.status === "paid",
  );
  if (!payment) return null;

  const { data: up } = await admin
    .from("user_profiles")
    .select("full_name, fire_nepal_id")
    .eq("id", userId)
    .maybeSingle();

  return {
    payment,
    fullName: (up?.full_name as string | null | undefined)?.trim() || "FIRE Nepal Member",
    fireNepalId: (up?.fire_nepal_id as string | null | undefined)?.trim() || null,
  };
}
