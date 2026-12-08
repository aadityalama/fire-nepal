#!/usr/bin/env node
/**
 * Subscription & Billing History unit + architecture tests (no live payments).
 * Run: npx tsx --test scripts/membership-billing-history.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { deriveReceiptNumber, resolveReceiptNumber } from "../src/lib/membership-billing/receipt-number.ts";
import { derivePurchaseTypes } from "../src/lib/membership-billing/purchase-type.ts";
import { computeLifetimeTotals } from "../src/lib/membership-billing/lifetime-totals.ts";
import { deriveCatalogDiscountSnapshot } from "../src/lib/membership-billing/catalog-pricing.ts";
import { reconcileMembershipRequests } from "../src/lib/membership-billing/reconcile-requests.ts";
import { mapRequestStatusToBillingStatus } from "../src/lib/membership-billing/status-labels.ts";
import { MEMBERSHIP_PLAN_PRICE_NPR } from "../src/lib/membership-payment.ts";

function read(path) {
  return readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
}

test("receipt numbers are stable and prefixed", () => {
  const id = "a1b2c3d4-e5f6-7890-abcd-ef1234567890";
  assert.equal(deriveReceiptNumber(id), "FN-RCP-A1B2C3D4E5F6");
  assert.equal(resolveReceiptNumber(null, id), "FN-RCP-A1B2C3D4E5F6");
  assert.equal(resolveReceiptNumber(" FN-CUSTOM-1 ", id), "FN-CUSTOM-1");
});

test("purchase type: first / renewal / upgrade", () => {
  const map = derivePurchaseTypes([
    { id: "1", paymentDateIso: "2024-01-01T00:00:00Z", planPurchased: "premium", amountPaid: 500, status: "paid" },
    { id: "2", paymentDateIso: "2025-01-01T00:00:00Z", planPurchased: "premium", amountPaid: 500, status: "paid" },
    { id: "3", paymentDateIso: "2025-06-01T00:00:00Z", planPurchased: "elite", amountPaid: 800, status: "paid" },
    { id: "p", paymentDateIso: "2025-07-01T00:00:00Z", planPurchased: "elite", amountPaid: 800, status: "pending" },
  ]);
  assert.equal(map.get("1"), "new_subscription");
  assert.equal(map.get("2"), "renewal");
  assert.equal(map.get("3"), "upgrade");
  assert.equal(map.get("p"), null);
});

test("lifetime paid accounts for refunds and ignores pending/zero", () => {
  const totals = computeLifetimeTotals([
    { amountPaid: 500, currency: "NPR", status: "paid", paymentDateIso: "2024-01-01T00:00:00Z" },
    { amountPaid: 800, currency: "NPR", status: "paid", paymentDateIso: "2025-01-01T00:00:00Z" },
    { amountPaid: -200, currency: "NPR", status: "refunded", paymentDateIso: "2025-02-01T00:00:00Z" },
    { amountPaid: 500, currency: "NPR", status: "pending", paymentDateIso: "2025-03-01T00:00:00Z" },
    { amountPaid: 0, currency: "NPR", status: "cancelled", paymentDateIso: "2025-04-01T00:00:00Z" },
  ]);
  assert.equal(totals.lifetimePaidNpr, 1100);
  assert.equal(totals.totalSuccessfulPayments, 2);
  assert.equal(totals.lastSuccessfulPaymentAmount, 800);
});

test("lifetime totals never combine currencies without conversion", () => {
  const totals = computeLifetimeTotals([
    { amountPaid: 500, currency: "NPR", status: "paid", paymentDateIso: "2024-01-01T00:00:00Z" },
    { amountPaid: 10, currency: "USD", status: "paid", paymentDateIso: "2024-02-01T00:00:00Z" },
  ]);
  assert.equal(totals.currenciesMixedWithoutConversion, true);
  assert.equal(totals.lifetimePaidNpr, null);
});

test("catalog discount only when paid amount matches founder price", () => {
  const ok = deriveCatalogDiscountSnapshot("premium", MEMBERSHIP_PLAN_PRICE_NPR.premium);
  assert.equal(ok.originalAmount, 556);
  assert.equal(ok.discountAmount, 56);
  const custom = deriveCatalogDiscountSnapshot("premium", 450);
  assert.equal(custom.originalAmount, null);
  assert.equal(custom.discountAmount, null);
});

test("architecture: reuses revenue_events ledger and does not invent a second payment system", () => {
  const fetchSrc = read("src/lib/membership-billing/fetch-billing-history.ts");
  const approveSrc = read("app/api/admin/membership-requests/[id]/route.ts");
  const navSrc = read("src/components/product/auth/UserMenuDropdown.tsx");
  const pageSrc = read("app/dashboard/subscription-billing/page.tsx");
  const receiptSrc = read("app/api/membership/billing/[id]/receipt/route.ts");

  assert.match(fetchSrc, /revenue_events/);
  assert.match(fetchSrc, /membership_requests/);
  assert.match(fetchSrc, /getMembershipByUserId/);
  assert.match(approveSrc, /membership_request_id/);
  assert.match(approveSrc, /buildMembershipPaymentLedgerExtras/);
  assert.match(navSrc, /Subscription & Billing/);
  assert.match(navSrc, /\/dashboard\/subscription-billing/);
  assert.match(pageSrc, /SubscriptionBillingPage/);
  assert.match(receiptSrc, /fetchOwnedPaidLedgerForReceipt/);
  assert.match(receiptSrc, /Unauthorized/);
});

test("migration is additive only (no drop table / truncate)", () => {
  const sql = read("supabase/migrations/20261207160000_revenue_events_billing_receipt_columns.sql");
  assert.doesNotMatch(sql, /drop table/i);
  assert.doesNotMatch(sql, /truncate/i);
  assert.doesNotMatch(sql, /delete from/i);
  assert.match(sql, /add column if not exists/);
  assert.match(sql, /revenue_events_select_own/);
  assert.match(sql, /grant select on table public\.revenue_events to authenticated/i);
  assert.match(sql, /revoke insert, update, delete on table public\.revenue_events from authenticated/i);
  // Conservative production backfill — membership_payment + subscription + amount > 0 only.
  assert.match(sql, /event_type = 'membership_payment'/);
  assert.match(sql, /kind = 'subscription'/);
  assert.match(sql, /payment_status is null/);
  assert.match(sql, /amount_npr > 0/);
  // Must not stamp receipts/paid on all historical rows.
  assert.doesNotMatch(sql, /set receipt_number = 'FN-RCP-'[\s\S]*where receipt_number is null;/i);
});

test("unmatched approved requests are verification_needed, not Paid", () => {
  assert.equal(mapRequestStatusToBillingStatus("approved", false), "verification_needed");
  assert.equal(mapRequestStatusToBillingStatus("approved", true), "paid");
  assert.equal(mapRequestStatusToBillingStatus("pending"), "pending");
  assert.equal(mapRequestStatusToBillingStatus("rejected"), "failed");
});

test("reconciliation: June 7 ledger + June 8 unmatched approved → verification needed + possible duplicate", () => {
  const recon = reconcileMembershipRequests(
    [
      {
        id: "req-june8",
        created_at: "2026-06-08T10:00:00.000Z",
        reviewed_at: "2026-06-08T12:00:00.000Z",
        plan_type: "elite",
        amount_npr: 800,
        reference: null,
        status: "approved",
      },
    ],
    [
      {
        id: "ledger-june7",
        created_at: "2026-06-07T10:00:00.000Z",
        plan_type: "elite",
        amount_npr: 800,
        membership_request_id: null,
        external_ref: "admin_renew:x:2026-06-07",
      },
    ],
  );
  const info = recon.get("req-june8");
  assert.equal(info?.unmatchedApproved, true);
  assert.equal(info?.possibleDuplicateOfLedgerId, "ledger-june7");
  assert.match(info?.note ?? "", /Payment verification needed/i);
});

test("verification_needed amounts are excluded from lifetime paid", () => {
  const totals = computeLifetimeTotals([
    { amountPaid: 800, currency: "NPR", status: "paid", paymentDateIso: "2026-06-07T00:00:00Z" },
    {
      amountPaid: 800,
      currency: "NPR",
      status: "verification_needed",
      paymentDateIso: "2026-06-08T00:00:00Z",
    },
  ]);
  assert.equal(totals.lifetimePaidNpr, 800);
  assert.equal(totals.totalSuccessfulPayments, 1);
});

test("UI uses expandable cards and compact mobile nav", () => {
  const page = read("src/components/dashboard/SubscriptionBillingPage.tsx");
  const shell = read("src/components/dashboard/FireDashboardShell.tsx");
  assert.match(page, /ExpandablePaymentCard/);
  assert.match(page, /aria-expanded/);
  assert.match(page, /monthKey/);
  assert.match(shell, /MOBILE_NAV/);
  assert.match(shell, /safe-area-inset-bottom/);
  assert.match(shell, /label: "Billing"/);
});

test("supabase health route reports booleans only (no secret leakage)", () => {
  const src = read("app/api/health/supabase/route.ts");
  assert.match(src, /supabaseConfigured/);
  assert.match(src, /isSupabaseConfigured/);
  assert.doesNotMatch(src, /SUPABASE_SERVICE_ROLE_KEY/);
  assert.doesNotMatch(src, /process\.env\.NEXT_PUBLIC_SUPABASE_URL(?!\s*[),])/);
  assert.match(src, /Never returns URL\/key values/);
});
