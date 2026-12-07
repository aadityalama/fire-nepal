"use client";

import {
  BadgeCheck,
  CreditCard,
  Crown,
  Download,
  Filter,
  Gem,
  Loader2,
  Receipt,
  RefreshCw,
  Sparkles,
} from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useFireTheme } from "@/contexts/FireThemeContext";
import { useProductAuth } from "@/contexts/ProductAuthContext";
import { PAYMENT_STATUS_LABEL, PURCHASE_TYPE_LABEL } from "@/lib/membership-billing/status-labels";
import type {
  BillingHistoryPayment,
  BillingHistoryResponse,
  BillingPaymentStatus,
} from "@/lib/membership-billing/types";
import { TIER_DISPLAY } from "@/lib/fire-membership";
import { isSupabaseConfigured } from "@/lib/supabase/config";

function formatMoney(amount: number | null | undefined, currency = "NPR"): string {
  if (amount == null || !Number.isFinite(amount)) return "—";
  return `${currency} ${new Intl.NumberFormat("en-NP", { maximumFractionDigits: 0 }).format(Math.round(amount))}`;
}

function formatDate(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeZone: "Asia/Kathmandu",
  }).format(d);
}

function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kathmandu",
  }).format(d);
}

function planLabel(plan: string | null | undefined): string {
  if (plan === "elite") return "Elite";
  if (plan === "premium") return "Premium";
  if (plan === "free") return "Free";
  return "—";
}

function statusTone(status: BillingPaymentStatus, light: boolean): string {
  if (status === "paid") {
    return light
      ? "border-emerald-300/70 bg-emerald-50 text-emerald-800"
      : "border-emerald-400/35 bg-emerald-500/15 text-emerald-200";
  }
  if (status === "pending") {
    return light
      ? "border-amber-300/80 bg-amber-50 text-amber-900"
      : "border-amber-400/35 bg-amber-500/15 text-amber-100";
  }
  if (status === "refunded") {
    return light
      ? "border-sky-300/80 bg-sky-50 text-sky-900"
      : "border-sky-400/35 bg-sky-500/15 text-sky-100";
  }
  if (status === "cancelled") {
    return light
      ? "border-slate-300 bg-slate-100 text-slate-700"
      : "border-white/15 bg-white/5 text-zinc-300";
  }
  return light
    ? "border-rose-300/80 bg-rose-50 text-rose-800"
    : "border-rose-400/35 bg-rose-500/15 text-rose-200";
}

function Metric({
  label,
  value,
  hint,
  light,
  elite,
}: {
  label: string;
  value: string;
  hint?: string;
  light: boolean;
  elite?: boolean;
}) {
  return (
    <div
      className={`rounded-2xl border p-4 sm:p-5 ${
        elite
          ? light
            ? "border-amber-300/70 bg-gradient-to-br from-amber-50 via-white to-emerald-50/40"
            : "border-amber-400/30 bg-gradient-to-br from-amber-500/10 via-[#0a1610] to-[#04140f]"
          : light
            ? "border-emerald-200/70 bg-white/90"
            : "border-white/10 bg-white/[0.04]"
      }`}
    >
      <p
        className={`text-[10px] font-black uppercase tracking-[0.14em] ${
          light ? "text-emerald-700/70" : "text-zinc-500"
        }`}
      >
        {label}
      </p>
      <p className={`mt-2 text-lg font-black sm:text-xl ${light ? "text-slate-900" : "text-white"}`}>{value}</p>
      {hint ? (
        <p className={`mt-1 text-xs font-medium ${light ? "text-slate-500" : "text-zinc-500"}`}>{hint}</p>
      ) : null}
    </div>
  );
}

function PaymentStatusBadge({ status, light }: { status: BillingPaymentStatus; light: boolean }) {
  return (
    <span
      className={`inline-flex rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-wide ${statusTone(status, light)}`}
    >
      {PAYMENT_STATUS_LABEL[status]}
    </span>
  );
}

function PaymentCard({
  payment,
  light,
  onDownload,
  downloadingId,
}: {
  payment: BillingHistoryPayment;
  light: boolean;
  onDownload: (p: BillingHistoryPayment) => void;
  downloadingId: string | null;
}) {
  return (
    <article
      className={`rounded-2xl border p-4 ${
        light ? "border-emerald-200/70 bg-white/95" : "border-white/10 bg-black/25"
      }`}
    >
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className={`text-sm font-black ${light ? "text-slate-900" : "text-white"}`}>
            {planLabel(payment.planPurchased)} · {formatMoney(payment.amountPaid, payment.currency)}
          </p>
          <p className={`mt-1 text-xs font-medium ${light ? "text-slate-500" : "text-zinc-500"}`}>
            {formatDateTime(payment.paymentDateIso)}
          </p>
        </div>
        <PaymentStatusBadge status={payment.status} light={light} />
      </div>
      <dl className="mt-3 grid grid-cols-1 gap-2 text-xs sm:grid-cols-2">
        <div>
          <dt className={light ? "text-slate-500" : "text-zinc-500"}>Transaction</dt>
          <dd className={`mt-0.5 break-all font-mono font-bold ${light ? "text-slate-800" : "text-zinc-200"}`}>
            {payment.transactionId}
          </dd>
        </div>
        <div>
          <dt className={light ? "text-slate-500" : "text-zinc-500"}>Receipt</dt>
          <dd className={`mt-0.5 font-mono font-bold ${light ? "text-slate-800" : "text-zinc-200"}`}>
            {payment.receiptNumber ?? "—"}
          </dd>
        </div>
        <div>
          <dt className={light ? "text-slate-500" : "text-zinc-500"}>Method</dt>
          <dd className={`mt-0.5 font-bold ${light ? "text-slate-800" : "text-zinc-200"}`}>
            {payment.paymentMethod ?? "—"}
          </dd>
        </div>
        <div>
          <dt className={light ? "text-slate-500" : "text-zinc-500"}>Purchase type</dt>
          <dd className={`mt-0.5 font-bold ${light ? "text-slate-800" : "text-zinc-200"}`}>
            {payment.purchaseType ? PURCHASE_TYPE_LABEL[payment.purchaseType] : "—"}
          </dd>
        </div>
        <div>
          <dt className={light ? "text-slate-500" : "text-zinc-500"}>Period</dt>
          <dd className={`mt-0.5 font-bold ${light ? "text-slate-800" : "text-zinc-200"}`}>
            {payment.periodStartIso || payment.periodEndIso
              ? `${formatDate(payment.periodStartIso)} → ${formatDate(payment.periodEndIso)}`
              : payment.subscriptionDurationLabel ?? "Unavailable"}
          </dd>
        </div>
        <div>
          <dt className={light ? "text-slate-500" : "text-zinc-500"}>Discount</dt>
          <dd className={`mt-0.5 font-bold ${light ? "text-slate-800" : "text-zinc-200"}`}>
            {payment.discountAmount != null
              ? formatMoney(payment.discountAmount, payment.currency)
              : "Unavailable"}
          </dd>
        </div>
      </dl>
      {payment.historicalEvidenceNote ? (
        <p className={`mt-3 text-[11px] font-medium ${light ? "text-amber-800" : "text-amber-200/80"}`}>
          {payment.historicalEvidenceNote}
        </p>
      ) : null}
      {payment.receiptAvailable && payment.ledgerId ? (
        <button
          type="button"
          onClick={() => onDownload(payment)}
          disabled={downloadingId === payment.ledgerId}
          className={`mt-4 inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border px-4 text-sm font-black transition active:scale-[0.99] sm:w-auto ${
            light
              ? "border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100"
              : "border-emerald-400/30 bg-emerald-500/10 text-emerald-100 hover:bg-emerald-500/20"
          }`}
        >
          {downloadingId === payment.ledgerId ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
          Download receipt
        </button>
      ) : null}
    </article>
  );
}

export function SubscriptionBillingPage() {
  const { user } = useProductAuth();
  const { resolvedTheme } = useFireTheme();
  const light = resolvedTheme === "light";
  const [data, setData] = useState<BillingHistoryResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [year, setYear] = useState<string>("all");
  const [plan, setPlan] = useState<string>("all");
  const [status, setStatus] = useState<string>("all");
  const [downloadingId, setDownloadingId] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!user || !isSupabaseConfigured()) {
      setLoading(false);
      setError(!isSupabaseConfigured() ? "Billing history requires cloud authentication." : null);
      return;
    }
    setLoading(true);
    setError(null);
    try {
      const params = new URLSearchParams();
      if (year !== "all") params.set("year", year);
      if (plan !== "all") params.set("plan", plan);
      if (status !== "all") params.set("status", status);
      const qs = params.toString();
      const r = await fetch(`/api/membership/billing${qs ? `?${qs}` : ""}`, {
        credentials: "include",
        cache: "no-store",
      });
      const j = (await r.json().catch(() => ({}))) as BillingHistoryResponse & { error?: string };
      if (!r.ok) {
        setError(j.error || "Could not load subscription billing.");
        setData(null);
        return;
      }
      setData(j);
    } catch {
      setError("Could not load subscription billing.");
      setData(null);
    } finally {
      setLoading(false);
    }
  }, [user, year, plan, status]);

  useEffect(() => {
    void load();
  }, [load]);

  const onDownload = useCallback(async (payment: BillingHistoryPayment) => {
    if (!payment.ledgerId) return;
    setDownloadingId(payment.ledgerId);
    try {
      const r = await fetch(`/api/membership/billing/${payment.ledgerId}/receipt`, {
        credentials: "include",
        cache: "no-store",
      });
      if (!r.ok) {
        const j = (await r.json().catch(() => ({}))) as { error?: string };
        throw new Error(j.error || "Download failed");
      }
      const blob = await r.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `${payment.receiptNumber ?? "fire-nepal-receipt"}.pdf`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Receipt download failed");
    } finally {
      setDownloadingId(null);
    }
  }, []);

  const sub = data?.subscription;
  const elite = sub?.membershipPlan === "elite";
  const years = data?.filters.years ?? [];

  const remainingLabel = useMemo(() => {
    if (!sub || sub.membershipPlan === "free") return "—";
    if (sub.remainingDays == null) return "—";
    if (sub.remainingDays <= 0) return "Expired";
    return `${sub.remainingDays} day${sub.remainingDays === 1 ? "" : "s"}`;
  }, [sub]);

  if (!user) {
    return <div className={`py-20 text-center ${light ? "text-slate-500" : "text-zinc-500"}`}>Loading…</div>;
  }

  return (
    <div className="mx-auto max-w-6xl space-y-8 pb-28 lg:pb-12">
      <div className="animate-fade-up flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p
            className={`text-[10px] font-black uppercase tracking-[0.18em] ${
              light ? "text-emerald-700/70" : "text-emerald-300/60"
            }`}
          >
            Subscription & Billing
          </p>
          <h1 className={`mt-2 text-2xl font-black tracking-tight sm:text-4xl ${light ? "text-slate-900" : "text-white"}`}>
            Billing history
          </h1>
          <p className={`mt-2 max-w-2xl text-sm font-medium ${light ? "text-slate-600" : "text-emerald-100/55"}`}>
            Your verified membership payments, receipts, and lifetime totals — powered by the existing FIRE Nepal
            payment ledger.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/dashboard/membership#membership-plan-selection"
            className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl px-4 text-sm font-black transition ${
              light
                ? "bg-gradient-to-r from-emerald-500 to-lime-400 text-emerald-950 shadow-md"
                : "bg-gradient-to-r from-emerald-500 to-lime-400 text-emerald-950 shadow-lg"
            }`}
          >
            <CreditCard size={16} />
            Plans & Billing
          </Link>
          <button
            type="button"
            onClick={() => void load()}
            className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-4 text-sm font-black transition ${
              light
                ? "border-emerald-200 bg-white text-emerald-900 hover:bg-emerald-50"
                : "border-white/15 bg-white/[0.04] text-white hover:bg-white/10"
            }`}
          >
            <RefreshCw size={16} />
            Refresh
          </button>
        </div>
      </div>

      {loading && !data ? (
        <div
          className={`flex min-h-[180px] items-center justify-center gap-3 rounded-2xl border ${
            light ? "border-emerald-200/70 bg-white/80 text-slate-600" : "border-white/10 bg-white/[0.04] text-zinc-400"
          }`}
        >
          <Loader2 className="animate-spin" size={20} />
          Loading subscription billing…
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className={`rounded-2xl border p-5 ${
            light ? "border-rose-200 bg-rose-50 text-rose-900" : "border-rose-400/30 bg-rose-500/10 text-rose-100"
          }`}
        >
          <p className="text-sm font-black">Could not load billing</p>
          <p className="mt-1 text-sm font-medium">{error}</p>
        </div>
      ) : null}

      {sub ? (
        <section
          className={`relative overflow-hidden rounded-[1.75rem] border p-6 shadow-[0_28px_80px_rgba(0,0,0,0.18)] sm:p-8 ${
            elite
              ? light
                ? "border-amber-300/70 bg-gradient-to-br from-amber-50 via-white to-emerald-50"
                : "border-amber-400/35 bg-gradient-to-br from-amber-500/[0.14] via-[#0a1610] to-[#04140f]"
              : light
                ? "border-emerald-200/80 bg-gradient-to-br from-emerald-50 via-white to-slate-50"
                : "border-emerald-500/20 bg-gradient-to-br from-emerald-500/[0.12] via-[#04140f]/95 to-[#020807]"
          }`}
        >
          <div className="relative flex flex-col gap-5 lg:flex-row lg:items-center lg:justify-between">
            <div>
              <p
                className={`text-[10px] font-black uppercase tracking-[0.2em] ${
                  light ? "text-emerald-700/70" : "text-emerald-300/60"
                }`}
              >
                Current membership
              </p>
              <div className="mt-3 flex flex-wrap items-center gap-3">
                <span
                  className={`inline-flex items-center gap-2 rounded-full border px-4 py-2 text-sm font-black shadow-lg ring-1 ${
                    elite
                      ? light
                        ? "border-amber-400/50 bg-amber-100 text-amber-950 ring-amber-200"
                        : "border-amber-400/40 bg-amber-500/15 text-amber-50 ring-amber-400/20"
                      : light
                        ? "border-emerald-300 bg-emerald-100 text-emerald-950 ring-emerald-200"
                        : `border-white/10 text-white ring-white/10 bg-gradient-to-r ${TIER_DISPLAY[sub.membershipPlan].accent}`
                  }`}
                >
                  {sub.membershipPlan === "elite" ? <Crown size={18} /> : null}
                  {sub.membershipPlan === "premium" ? <Gem size={18} /> : null}
                  {sub.membershipPlan === "free" ? <Sparkles size={18} /> : null}
                  {planLabel(sub.membershipPlan)}
                </span>
                <span
                  className={`inline-flex items-center gap-1 rounded-full border px-3 py-1.5 text-[10px] font-black uppercase tracking-wide ${
                    light ? "border-emerald-200 bg-white text-emerald-800" : "border-emerald-400/35 bg-emerald-500/15 text-emerald-200"
                  }`}
                >
                  <BadgeCheck size={14} />
                  {sub.membershipStatusLabel}
                </span>
              </div>
            </div>
            <Link
              href={sub.renewalOrUpgradeHref}
              className={`inline-flex min-h-[48px] items-center justify-center rounded-xl px-5 text-sm font-black transition ${
                elite
                  ? light
                    ? "bg-gradient-to-r from-amber-500 to-yellow-400 text-amber-950"
                    : "bg-gradient-to-r from-amber-400 to-yellow-300 text-amber-950"
                  : "bg-gradient-to-r from-emerald-500 to-lime-400 text-emerald-950"
              }`}
            >
              Renew or upgrade
            </Link>
          </div>

          <div className="relative mt-6 grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Metric label="Subscription start" value={formatDate(sub.subscriptionStartIso)} light={light} elite={elite} />
            <Metric label="Membership expiry" value={formatDate(sub.membershipExpiryIso)} light={light} elite={elite} />
            <Metric label="Remaining days" value={remainingLabel} light={light} elite={elite} />
            <Metric label="Billing cycle" value={sub.billingCycle} light={light} elite={elite} />
            <Metric
              label="Last successful payment"
              value={formatDate(sub.lastSuccessfulPaymentDateIso)}
              hint={
                sub.lastSuccessfulPaymentAmount != null
                  ? formatMoney(sub.lastSuccessfulPaymentAmount, sub.lastSuccessfulPaymentCurrency ?? "NPR")
                  : undefined
              }
              light={light}
              elite={elite}
            />
            <Metric
              label="Lifetime amount paid"
              value={
                sub.lifetime.currenciesMixedWithoutConversion
                  ? "Mixed currencies"
                  : formatMoney(sub.lifetime.lifetimePaidNpr ?? sub.lifetime.byCurrency[0]?.lifetimePaid ?? 0, "NPR")
              }
              hint={
                sub.lifetime.currenciesMixedWithoutConversion
                  ? "Totals kept separate by currency (no conversion)."
                  : undefined
              }
              light={light}
              elite={elite}
            />
            <Metric
              label="Successful payments"
              value={String(sub.lifetime.totalSuccessfulPayments)}
              light={light}
              elite={elite}
            />
            <Metric
              label="Last payment amount"
              value={formatMoney(sub.lastSuccessfulPaymentAmount, sub.lastSuccessfulPaymentCurrency ?? "NPR")}
              light={light}
              elite={elite}
            />
          </div>
        </section>
      ) : null}

      <section className="space-y-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 className={`text-sm font-black uppercase tracking-[0.14em] ${light ? "text-emerald-700/80" : "text-emerald-300/70"}`}>
              Lifetime payment history
            </h2>
            <p className={`mt-1 text-xs font-medium ${light ? "text-slate-500" : "text-zinc-500"}`}>
              Newest first · verified ledger + your payment requests
            </p>
          </div>
          <div
            className={`flex flex-wrap items-center gap-2 rounded-2xl border p-2 ${
              light ? "border-emerald-200/70 bg-white/90" : "border-white/10 bg-black/30"
            }`}
          >
            <Filter size={14} className={light ? "text-emerald-700" : "text-emerald-300"} />
            <label className="sr-only" htmlFor="billing-year">
              Year
            </label>
            <select
              id="billing-year"
              value={year}
              onChange={(e) => setYear(e.target.value)}
              className={`min-h-[40px] rounded-xl border px-3 text-xs font-bold ${
                light ? "border-emerald-200 bg-white text-slate-800" : "border-white/10 bg-[#04140f] text-white"
              }`}
            >
              <option value="all">All years</option>
              {years.map((y) => (
                <option key={y} value={String(y)}>
                  {y}
                </option>
              ))}
            </select>
            <select
              aria-label="Membership plan filter"
              value={plan}
              onChange={(e) => setPlan(e.target.value)}
              className={`min-h-[40px] rounded-xl border px-3 text-xs font-bold ${
                light ? "border-emerald-200 bg-white text-slate-800" : "border-white/10 bg-[#04140f] text-white"
              }`}
            >
              <option value="all">All plans</option>
              <option value="premium">Premium</option>
              <option value="elite">Elite</option>
            </select>
            <select
              aria-label="Payment status filter"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className={`min-h-[40px] rounded-xl border px-3 text-xs font-bold ${
                light ? "border-emerald-200 bg-white text-slate-800" : "border-white/10 bg-[#04140f] text-white"
              }`}
            >
              <option value="all">All statuses</option>
              <option value="paid">Paid</option>
              <option value="pending">Pending</option>
              <option value="failed">Failed</option>
              <option value="cancelled">Cancelled</option>
              <option value="refunded">Refunded</option>
            </select>
          </div>
        </div>

        {sub?.historicalPaymentsUnavailableMessage ? (
          <div
            className={`rounded-2xl border p-5 text-sm font-medium ${
              light ? "border-amber-200 bg-amber-50 text-amber-950" : "border-amber-400/30 bg-amber-500/10 text-amber-50"
            }`}
          >
            {sub.historicalPaymentsUnavailableMessage}
          </div>
        ) : null}

        {!loading && data && data.payments.length === 0 ? (
          <div
            className={`rounded-2xl border p-8 text-center ${
              light ? "border-emerald-200/70 bg-white/90 text-slate-600" : "border-white/10 bg-white/[0.04] text-zinc-400"
            }`}
          >
            <Receipt className="mx-auto mb-3 opacity-70" size={28} />
            <p className={`text-sm font-black ${light ? "text-slate-900" : "text-white"}`}>No payments match these filters</p>
            <p className="mt-1 text-xs font-medium">
              Submit a payment from{" "}
              <Link href="/dashboard/membership" className="underline">
                Plans & Billing
              </Link>{" "}
              to start your history.
            </p>
          </div>
        ) : null}

        {/* Mobile cards */}
        <div className="grid gap-3 md:hidden">
          {(data?.payments ?? []).map((p) => (
            <PaymentCard
              key={p.id}
              payment={p}
              light={light}
              onDownload={onDownload}
              downloadingId={downloadingId}
            />
          ))}
        </div>

        {/* Desktop table */}
        {(data?.payments?.length ?? 0) > 0 ? (
          <div
            className={`hidden overflow-hidden rounded-2xl border md:block ${
              light ? "border-emerald-200/70 bg-white/95" : "border-white/10 bg-black/20"
            }`}
          >
            <div className="w-full overflow-x-auto">
              <table className="min-w-full text-left text-sm">
                <thead
                  className={`text-[10px] font-black uppercase tracking-[0.12em] ${
                    light ? "bg-emerald-50 text-emerald-800" : "bg-white/[0.04] text-emerald-300/70"
                  }`}
                >
                  <tr>
                    <th className="px-4 py-3">Date</th>
                    <th className="px-4 py-3">Plan</th>
                    <th className="px-4 py-3">Amount</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Type</th>
                    <th className="px-4 py-3">Reference</th>
                    <th className="px-4 py-3">Receipt</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.payments ?? []).map((p) => (
                    <tr
                      key={p.id}
                      className={`border-t ${light ? "border-emerald-100/80" : "border-white/5"}`}
                    >
                      <td className={`px-4 py-3 align-top ${light ? "text-slate-700" : "text-zinc-300"}`}>
                        <div className="font-bold">{formatDateTime(p.paymentDateIso)}</div>
                        <div className={`mt-1 font-mono text-[11px] ${light ? "text-slate-500" : "text-zinc-500"}`}>
                          {p.transactionId.slice(0, 8)}…
                        </div>
                      </td>
                      <td className={`px-4 py-3 align-top font-bold ${light ? "text-slate-900" : "text-white"}`}>
                        {planLabel(p.planPurchased)}
                        <div className={`mt-1 text-[11px] font-medium ${light ? "text-slate-500" : "text-zinc-500"}`}>
                          {p.subscriptionDurationLabel ?? "—"}
                        </div>
                      </td>
                      <td className={`px-4 py-3 align-top font-black ${light ? "text-slate-900" : "text-white"}`}>
                        {formatMoney(p.amountPaid, p.currency)}
                        <div className={`mt-1 text-[11px] font-medium ${light ? "text-slate-500" : "text-zinc-500"}`}>
                          Disc.{" "}
                          {p.discountAmount != null ? formatMoney(p.discountAmount, p.currency) : "n/a"}
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top">
                        <PaymentStatusBadge status={p.status} light={light} />
                      </td>
                      <td className={`px-4 py-3 align-top font-medium ${light ? "text-slate-700" : "text-zinc-300"}`}>
                        {p.purchaseType ? PURCHASE_TYPE_LABEL[p.purchaseType] : "—"}
                      </td>
                      <td className={`px-4 py-3 align-top ${light ? "text-slate-700" : "text-zinc-300"}`}>
                        <div className="max-w-[12rem] break-all font-mono text-xs">{p.paymentReference ?? "—"}</div>
                        <div className={`mt-1 text-[11px] ${light ? "text-slate-500" : "text-zinc-500"}`}>
                          {p.paymentMethod ?? "—"}
                        </div>
                      </td>
                      <td className="px-4 py-3 align-top">
                        {p.receiptAvailable && p.ledgerId ? (
                          <button
                            type="button"
                            onClick={() => void onDownload(p)}
                            disabled={downloadingId === p.ledgerId}
                            className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border px-3 text-xs font-black transition ${
                              light
                                ? "border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100"
                                : "border-emerald-400/30 bg-emerald-500/10 text-emerald-100 hover:bg-emerald-500/20"
                            }`}
                          >
                            {downloadingId === p.ledgerId ? (
                              <Loader2 size={14} className="animate-spin" />
                            ) : (
                              <Download size={14} />
                            )}
                            PDF
                          </button>
                        ) : (
                          <span className={`text-xs font-medium ${light ? "text-slate-400" : "text-zinc-600"}`}>—</span>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </section>
    </div>
  );
}
