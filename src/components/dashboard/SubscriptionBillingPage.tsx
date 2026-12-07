"use client";

import {
  BadgeCheck,
  ChevronDown,
  Copy,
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

function monthKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Unknown";
  return new Intl.DateTimeFormat("en", {
    month: "long",
    year: "numeric",
    timeZone: "Asia/Kathmandu",
  }).format(d);
}

function statusTone(status: BillingPaymentStatus, light: boolean): string {
  if (status === "paid") {
    return light
      ? "border-emerald-300/70 bg-emerald-50 text-emerald-800"
      : "border-emerald-400/35 bg-emerald-500/15 text-emerald-200";
  }
  if (status === "pending" || status === "verification_needed") {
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

function CompactStat({
  label,
  value,
  hint,
  light,
}: {
  label: string;
  value: string;
  hint?: string;
  light: boolean;
}) {
  return (
    <div
      className={`min-w-0 rounded-2xl border px-3.5 py-3 ${
        light ? "border-emerald-200/70 bg-white/95" : "border-white/10 bg-white/[0.04]"
      }`}
    >
      <p className={`text-[10px] font-black uppercase tracking-[0.12em] ${light ? "text-emerald-700/70" : "text-zinc-500"}`}>
        {label}
      </p>
      <p className={`mt-1 truncate text-base font-black tabular-nums sm:text-lg ${light ? "text-slate-900" : "text-white"}`}>
        {value}
      </p>
      {hint ? (
        <p className={`mt-0.5 truncate text-[11px] font-medium ${light ? "text-slate-500" : "text-zinc-500"}`}>{hint}</p>
      ) : null}
    </div>
  );
}

function PaymentStatusBadge({ status, light }: { status: BillingPaymentStatus; light: boolean }) {
  const label =
    status === "verification_needed" ? "Verification needed" : PAYMENT_STATUS_LABEL[status];
  return (
    <span
      className={`inline-flex max-w-[9.5rem] truncate rounded-full border px-2 py-0.5 text-[9px] font-black uppercase tracking-wide ${statusTone(status, light)}`}
      title={PAYMENT_STATUS_LABEL[status]}
    >
      {label}
    </span>
  );
}

function ExpandablePaymentCard({
  payment,
  light,
  expanded,
  onToggle,
  onDownload,
  downloadingId,
}: {
  payment: BillingHistoryPayment;
  light: boolean;
  expanded: boolean;
  onToggle: () => void;
  onDownload: (p: BillingHistoryPayment) => void;
  downloadingId: string | null;
}) {
  const copyId = async () => {
    try {
      await navigator.clipboard.writeText(payment.transactionId);
    } catch {
      /* ignore */
    }
  };

  return (
    <article
      className={`overflow-hidden rounded-2xl border transition ${
        light ? "border-emerald-200/70 bg-white/95" : "border-white/10 bg-black/30"
      }`}
    >
      <button
        type="button"
        onClick={onToggle}
        className="flex w-full min-w-0 items-center gap-3 px-3.5 py-3 text-left touch-manipulation active:scale-[0.995]"
        aria-expanded={expanded}
      >
        <span
          className={`grid h-9 w-9 shrink-0 place-items-center rounded-xl border ${
            payment.planPurchased === "elite"
              ? light
                ? "border-amber-300 bg-amber-50 text-amber-700"
                : "border-amber-400/35 bg-amber-500/15 text-amber-200"
              : light
                ? "border-emerald-200 bg-emerald-50 text-emerald-700"
                : "border-emerald-400/25 bg-emerald-500/10 text-emerald-200"
          }`}
        >
          {payment.planPurchased === "elite" ? <Crown size={16} /> : <Receipt size={16} />}
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex min-w-0 items-center gap-2">
            <span className={`truncate text-sm font-black ${light ? "text-slate-900" : "text-white"}`}>
              {planLabel(payment.planPurchased)}
            </span>
            <PaymentStatusBadge status={payment.status} light={light} />
          </span>
          <span className={`mt-0.5 block truncate text-[11px] font-medium ${light ? "text-slate-500" : "text-zinc-500"}`}>
            {formatDate(payment.paymentDateIso)}
            {payment.purchaseType ? ` · ${PURCHASE_TYPE_LABEL[payment.purchaseType]}` : ""}
          </span>
        </span>
        <span className={`shrink-0 text-sm font-black tabular-nums ${light ? "text-slate-900" : "text-white"}`}>
          {formatMoney(payment.amountPaid, payment.currency)}
        </span>
        <ChevronDown
          size={16}
          className={`shrink-0 transition ${expanded ? "rotate-180" : ""} ${light ? "text-slate-400" : "text-zinc-500"}`}
        />
      </button>

      {expanded ? (
        <div
          className={`space-y-3 border-t px-3.5 py-3 text-xs ${
            light ? "border-emerald-100 bg-emerald-50/40" : "border-white/5 bg-white/[0.02]"
          }`}
        >
          <div className="flex flex-wrap items-center gap-2">
            <span className={light ? "text-slate-500" : "text-zinc-500"}>Transaction ID</span>
            <code className={`max-w-full break-all font-mono font-bold ${light ? "text-slate-800" : "text-zinc-200"}`}>
              {payment.transactionId}
            </code>
            <button
              type="button"
              onClick={() => void copyId()}
              className={`inline-flex min-h-[36px] items-center gap-1 rounded-lg border px-2.5 text-[11px] font-black ${
                light
                  ? "border-emerald-200 bg-white text-emerald-800"
                  : "border-white/10 bg-white/5 text-emerald-100"
              }`}
            >
              <Copy size={12} />
              Copy
            </button>
          </div>
          <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            <div>
              <dt className={light ? "text-slate-500" : "text-zinc-500"}>Receipt number</dt>
              <dd className={`mt-0.5 font-mono font-bold ${light ? "text-slate-800" : "text-zinc-200"}`}>
                {payment.receiptNumber ?? "—"}
              </dd>
            </div>
            <div>
              <dt className={light ? "text-slate-500" : "text-zinc-500"}>Payment method</dt>
              <dd className={`mt-0.5 font-bold ${light ? "text-slate-800" : "text-zinc-200"}`}>
                {payment.paymentMethod ?? "—"}
              </dd>
            </div>
            <div>
              <dt className={light ? "text-slate-500" : "text-zinc-500"}>Original amount</dt>
              <dd className={`mt-0.5 font-bold ${light ? "text-slate-800" : "text-zinc-200"}`}>
                {payment.originalAmount != null ? formatMoney(payment.originalAmount, payment.currency) : "Unavailable"}
              </dd>
            </div>
            <div>
              <dt className={light ? "text-slate-500" : "text-zinc-500"}>Discount</dt>
              <dd className={`mt-0.5 font-bold ${light ? "text-slate-800" : "text-zinc-200"}`}>
                {payment.discountAmount != null ? formatMoney(payment.discountAmount, payment.currency) : "Unavailable"}
              </dd>
            </div>
            <div>
              <dt className={light ? "text-slate-500" : "text-zinc-500"}>Actual paid</dt>
              <dd className={`mt-0.5 font-black ${light ? "text-slate-900" : "text-white"}`}>
                {formatMoney(payment.amountPaid, payment.currency)}
              </dd>
            </div>
            <div>
              <dt className={light ? "text-slate-500" : "text-zinc-500"}>Duration</dt>
              <dd className={`mt-0.5 font-bold ${light ? "text-slate-800" : "text-zinc-200"}`}>
                {payment.subscriptionDurationLabel ?? "—"}
              </dd>
            </div>
            <div className="sm:col-span-2">
              <dt className={light ? "text-slate-500" : "text-zinc-500"}>Subscription period</dt>
              <dd className={`mt-0.5 font-bold ${light ? "text-slate-800" : "text-zinc-200"}`}>
                {payment.periodStartIso || payment.periodEndIso
                  ? `${formatDate(payment.periodStartIso)} → ${formatDate(payment.periodEndIso)}`
                  : "Unavailable (not stored on verified historical record)"}
              </dd>
            </div>
          </dl>
          {payment.historicalEvidenceNote ? (
            <p className={`rounded-xl border px-3 py-2 text-[11px] font-medium leading-relaxed ${
              light ? "border-amber-200 bg-amber-50 text-amber-950" : "border-amber-400/25 bg-amber-500/10 text-amber-50"
            }`}>
              {payment.historicalEvidenceNote}
            </p>
          ) : null}
          {payment.receiptAvailable && payment.ledgerId ? (
            <button
              type="button"
              onClick={() => onDownload(payment)}
              disabled={downloadingId === payment.ledgerId}
              className={`inline-flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border px-4 text-sm font-black transition sm:w-auto ${
                light
                  ? "border-emerald-300 bg-emerald-50 text-emerald-900 hover:bg-emerald-100"
                  : "border-emerald-400/30 bg-emerald-500/10 text-emerald-100 hover:bg-emerald-500/20"
              }`}
            >
              {downloadingId === payment.ledgerId ? <Loader2 size={16} className="animate-spin" /> : <Download size={16} />}
              Download PDF receipt
            </button>
          ) : null}
        </div>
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
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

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
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) void load();
    });
    return () => {
      cancelled = true;
    };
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

  const progressPct = useMemo(() => {
    if (!sub || sub.membershipPlan === "free" || sub.remainingDays == null) return 0;
    if (!Number.isFinite(sub.remainingDays)) return 100;
    const pct = Math.max(0, Math.min(100, (sub.remainingDays / 365) * 100));
    return pct;
  }, [sub]);

  const grouped = useMemo(() => {
    const map = new Map<string, BillingHistoryPayment[]>();
    for (const p of data?.payments ?? []) {
      const key = monthKey(p.paymentDateIso);
      const list = map.get(key) ?? [];
      list.push(p);
      map.set(key, list);
    }
    return [...map.entries()];
  }, [data?.payments]);

  const toggleExpanded = (id: string) => {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  if (!user) {
    return <div className={`py-20 text-center ${light ? "text-slate-500" : "text-zinc-500"}`}>Loading…</div>;
  }

  return (
    <div className="mx-auto max-w-6xl space-y-6 overflow-x-clip pb-[calc(6.5rem+env(safe-area-inset-bottom,0px))] lg:pb-12">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div className="min-w-0">
          <p
            className={`text-[10px] font-black uppercase tracking-[0.18em] ${
              light ? "text-emerald-700/70" : "text-emerald-300/60"
            }`}
          >
            Subscription & Billing
          </p>
          <h1 className={`mt-1 text-2xl font-black tracking-tight sm:text-3xl ${light ? "text-slate-900" : "text-white"}`}>
            Billing
          </h1>
          <p className={`mt-1 max-w-xl text-sm font-medium ${light ? "text-slate-600" : "text-emerald-100/55"}`}>
            Verified membership payments and lifetime totals from the FIRE Nepal ledger.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Link
            href="/dashboard/membership#membership-plan-selection"
            className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-lime-400 px-4 text-sm font-black text-emerald-950"
          >
            <CreditCard size={16} />
            Plans
          </Link>
          <button
            type="button"
            onClick={() => void load()}
            className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl border px-4 text-sm font-black ${
              light
                ? "border-emerald-200 bg-white text-emerald-900"
                : "border-white/15 bg-white/[0.04] text-white"
            }`}
          >
            <RefreshCw size={16} />
            Refresh
          </button>
        </div>
      </div>

      {loading && !data ? (
        <div
          className={`flex min-h-[140px] items-center justify-center gap-3 rounded-2xl border ${
            light ? "border-emerald-200/70 bg-white/80 text-slate-600" : "border-white/10 bg-white/[0.04] text-zinc-400"
          }`}
        >
          <Loader2 className="animate-spin" size={20} />
          Loading billing…
        </div>
      ) : null}

      {error ? (
        <div
          role="alert"
          className={`rounded-2xl border p-4 text-sm ${
            light ? "border-rose-200 bg-rose-50 text-rose-900" : "border-rose-400/30 bg-rose-500/10 text-rose-100"
          }`}
        >
          <p className="font-black">Could not load billing</p>
          <p className="mt-1 font-medium">{error}</p>
        </div>
      ) : null}

      {sub ? (
        <>
          <section
            className={`relative overflow-hidden rounded-[1.5rem] border p-5 sm:p-6 ${
              elite
                ? light
                  ? "border-amber-300/80 bg-gradient-to-br from-amber-50 via-white to-yellow-50"
                  : "border-amber-400/40 bg-gradient-to-br from-amber-500/20 via-[#12100a] to-[#0a1610]"
                : light
                  ? "border-emerald-200/80 bg-gradient-to-br from-emerald-50 via-white to-slate-50"
                  : "border-emerald-500/25 bg-gradient-to-br from-emerald-500/15 via-[#04140f] to-[#020807]"
            }`}
          >
            {elite ? (
              <div
                className="pointer-events-none absolute -right-10 -top-10 h-40 w-40 rounded-full bg-amber-400/20 blur-3xl"
                aria-hidden
              />
            ) : null}
            <div className="relative flex flex-col gap-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p
                    className={`text-[10px] font-black uppercase tracking-[0.18em] ${
                      elite
                        ? light
                          ? "text-amber-800/70"
                          : "text-amber-200/70"
                        : light
                          ? "text-emerald-700/70"
                          : "text-emerald-300/60"
                    }`}
                  >
                    Current membership
                  </p>
                  <div className="mt-2 flex flex-wrap items-center gap-2">
                    <span
                      className={`inline-flex items-center gap-2 rounded-full border px-3.5 py-1.5 text-sm font-black ${
                        elite
                          ? light
                            ? "border-amber-400/60 bg-gradient-to-r from-amber-200 to-yellow-100 text-amber-950"
                            : "border-amber-300/50 bg-gradient-to-r from-amber-500/25 to-yellow-400/15 text-amber-50"
                          : light
                            ? "border-emerald-300 bg-emerald-100 text-emerald-950"
                            : "border-emerald-400/30 bg-emerald-500/15 text-emerald-50"
                      }`}
                    >
                      {sub.membershipPlan === "elite" ? <Crown size={16} /> : null}
                      {sub.membershipPlan === "premium" ? <Gem size={16} /> : null}
                      {sub.membershipPlan === "free" ? <Sparkles size={16} /> : null}
                      {planLabel(sub.membershipPlan)}
                    </span>
                    <span
                      className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-black uppercase tracking-wide ${
                        light ? "border-emerald-200 bg-white text-emerald-800" : "border-white/15 bg-black/20 text-emerald-100"
                      }`}
                    >
                      <BadgeCheck size={12} />
                      {sub.membershipStatusLabel}
                    </span>
                  </div>
                </div>
                <Link
                  href={sub.renewalOrUpgradeHref}
                  className={`shrink-0 inline-flex min-h-[44px] items-center justify-center rounded-xl px-4 text-sm font-black ${
                    elite
                      ? "bg-gradient-to-r from-amber-400 to-yellow-300 text-amber-950"
                      : "bg-gradient-to-r from-emerald-500 to-lime-400 text-emerald-950"
                  }`}
                >
                  Renew
                </Link>
              </div>

              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <div>
                  <p className={`text-[10px] font-black uppercase ${light ? "text-slate-500" : "text-zinc-500"}`}>
                    Remaining
                  </p>
                  <p className={`mt-0.5 text-sm font-black ${light ? "text-slate-900" : "text-white"}`}>{remainingLabel}</p>
                </div>
                <div>
                  <p className={`text-[10px] font-black uppercase ${light ? "text-slate-500" : "text-zinc-500"}`}>
                    Expiry
                  </p>
                  <p className={`mt-0.5 text-sm font-black ${light ? "text-slate-900" : "text-white"}`}>
                    {formatDate(sub.membershipExpiryIso)}
                  </p>
                </div>
                <div className="col-span-2 sm:col-span-1">
                  <p className={`text-[10px] font-black uppercase ${light ? "text-slate-500" : "text-zinc-500"}`}>
                    Started
                  </p>
                  <p className={`mt-0.5 text-sm font-black ${light ? "text-slate-900" : "text-white"}`}>
                    {formatDate(sub.subscriptionStartIso)}
                  </p>
                </div>
              </div>

              {sub.membershipPlan !== "free" ? (
                <div>
                  <div className="mb-1.5 flex items-center justify-between text-[10px] font-bold uppercase tracking-wide">
                    <span className={light ? "text-slate-500" : "text-zinc-500"}>Membership period</span>
                    <span className={elite ? (light ? "text-amber-800" : "text-amber-200") : light ? "text-emerald-700" : "text-emerald-300"}>
                      {Math.round(progressPct)}% remaining
                    </span>
                  </div>
                  <div
                    className={`h-2 overflow-hidden rounded-full ${
                      light ? "bg-slate-200/80" : "bg-black/40"
                    }`}
                  >
                    <div
                      className={`h-full rounded-full transition-all ${
                        elite
                          ? "bg-gradient-to-r from-amber-400 to-yellow-300"
                          : "bg-gradient-to-r from-emerald-500 to-lime-400"
                      }`}
                      style={{ width: `${progressPct}%` }}
                    />
                  </div>
                </div>
              ) : null}
            </div>
          </section>

          <section className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
            <CompactStat
              label="Total subscription paid"
              value={
                sub.lifetime.currenciesMixedWithoutConversion
                  ? "Mixed currencies"
                  : formatMoney(sub.lifetime.lifetimePaidNpr ?? sub.lifetime.byCurrency[0]?.lifetimePaid ?? 0, "NPR")
              }
              hint="Total verified subscription payments, minus refunds"
              light={light}
            />
            <CompactStat
              label="Successful payments"
              value={String(sub.lifetime.totalSuccessfulPayments)}
              hint="Total completed subscription payments"
              light={light}
            />
            <CompactStat
              label="Last verified payment"
              value={formatDate(sub.lastSuccessfulPaymentDateIso)}
              hint={
                sub.lastSuccessfulPaymentAmount != null
                  ? formatMoney(sub.lastSuccessfulPaymentAmount, sub.lastSuccessfulPaymentCurrency ?? "NPR")
                  : undefined
              }
              light={light}
            />
          </section>
        </>
      ) : null}

      <section className="space-y-3">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2
              className={`text-sm font-black uppercase tracking-[0.14em] ${
                light ? "text-emerald-700/80" : "text-emerald-300/70"
              }`}
            >
              Payment history
            </h2>
            <p className={`mt-0.5 text-xs font-medium ${light ? "text-slate-500" : "text-zinc-500"}`}>
              Newest first · tap a row to expand
            </p>
          </div>
          <div
            className={`flex max-w-full flex-wrap items-center gap-2 overflow-x-auto rounded-2xl border p-2 ${
              light ? "border-emerald-200/70 bg-white/90" : "border-white/10 bg-black/30"
            }`}
          >
            <Filter size={14} className={`shrink-0 ${light ? "text-emerald-700" : "text-emerald-300"}`} />
            <select
              aria-label="Year filter"
              value={year}
              onChange={(e) => setYear(e.target.value)}
              className={`min-h-[40px] rounded-xl border px-2.5 text-xs font-bold ${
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
              aria-label="Plan filter"
              value={plan}
              onChange={(e) => setPlan(e.target.value)}
              className={`min-h-[40px] rounded-xl border px-2.5 text-xs font-bold ${
                light ? "border-emerald-200 bg-white text-slate-800" : "border-white/10 bg-[#04140f] text-white"
              }`}
            >
              <option value="all">All plans</option>
              <option value="premium">Premium</option>
              <option value="elite">Elite</option>
            </select>
            <select
              aria-label="Status filter"
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className={`min-h-[40px] max-w-[11rem] rounded-xl border px-2.5 text-xs font-bold ${
                light ? "border-emerald-200 bg-white text-slate-800" : "border-white/10 bg-[#04140f] text-white"
              }`}
            >
              <option value="all">All statuses</option>
              <option value="paid">Paid</option>
              <option value="pending">Pending</option>
              <option value="verification_needed">Verification needed</option>
              <option value="failed">Failed</option>
              <option value="cancelled">Cancelled</option>
              <option value="refunded">Refunded</option>
            </select>
          </div>
        </div>

        {sub?.historicalPaymentsUnavailableMessage ? (
          <div
            className={`rounded-2xl border p-4 text-sm font-medium ${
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
              </Link>
              .
            </p>
          </div>
        ) : null}

        <div className="space-y-5">
          {grouped.map(([month, rows]) => (
            <div key={month} className="space-y-2">
              <h3
                className={`sticky top-[3.25rem] z-10 -mx-1 px-1 py-1 text-[11px] font-black uppercase tracking-[0.14em] backdrop-blur-md ${
                  light ? "bg-slate-100/90 text-emerald-800/80" : "bg-[#020807]/90 text-emerald-300/70"
                }`}
              >
                {month}
              </h3>
              <div className="space-y-2">
                {rows.map((p) => (
                  <ExpandablePaymentCard
                    key={p.id}
                    payment={p}
                    light={light}
                    expanded={expandedIds.has(p.id)}
                    onToggle={() => toggleExpanded(p.id)}
                    onDownload={onDownload}
                    downloadingId={downloadingId}
                  />
                ))}
              </div>
            </div>
          ))}
        </div>

        {/* Desktop dense table companion */}
        {(data?.payments?.length ?? 0) > 0 ? (
          <div
            className={`mt-4 hidden overflow-hidden rounded-2xl border lg:block ${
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
                    <th className="px-4 py-3">Receipt</th>
                  </tr>
                </thead>
                <tbody>
                  {(data?.payments ?? []).map((p) => (
                    <tr key={`tbl:${p.id}`} className={`border-t ${light ? "border-emerald-100/80" : "border-white/5"}`}>
                      <td className={`px-4 py-3 ${light ? "text-slate-700" : "text-zinc-300"}`}>
                        {formatDateTime(p.paymentDateIso)}
                      </td>
                      <td className={`px-4 py-3 font-bold ${light ? "text-slate-900" : "text-white"}`}>
                        {planLabel(p.planPurchased)}
                      </td>
                      <td className={`px-4 py-3 font-black ${light ? "text-slate-900" : "text-white"}`}>
                        {formatMoney(p.amountPaid, p.currency)}
                      </td>
                      <td className="px-4 py-3">
                        <PaymentStatusBadge status={p.status} light={light} />
                      </td>
                      <td className={`px-4 py-3 ${light ? "text-slate-700" : "text-zinc-300"}`}>
                        {p.purchaseType ? PURCHASE_TYPE_LABEL[p.purchaseType] : "—"}
                      </td>
                      <td className="px-4 py-3">
                        {p.receiptAvailable && p.ledgerId ? (
                          <button
                            type="button"
                            onClick={() => void onDownload(p)}
                            disabled={downloadingId === p.ledgerId}
                            className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border px-3 text-xs font-black ${
                              light
                                ? "border-emerald-300 bg-emerald-50 text-emerald-900"
                                : "border-emerald-400/30 bg-emerald-500/10 text-emerald-100"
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
                          <span className={light ? "text-slate-400" : "text-zinc-600"}>—</span>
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
