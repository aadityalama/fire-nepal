import type { BillingLifetimeTotals, BillingPaymentStatus } from "@/lib/membership-billing/types";

export type LifetimeSeed = {
  amountPaid: number;
  currency: string;
  status: BillingPaymentStatus;
  paymentDateIso: string;
};

/**
 * Lifetime paid from verified cash movements only.
 * - Paid positive amounts count toward totals.
 * - Refunded negative amounts reduce lifetime paid.
 * - Pending / failed / cancelled / zero complimentary adjustments are excluded.
 * - Currencies are never combined without conversion.
 */
export function computeLifetimeTotals(rows: LifetimeSeed[]): BillingLifetimeTotals {
  const byCurrencyMap = new Map<string, { lifetimePaid: number; successfulPayments: number }>();
  let lastDate: string | null = null;
  let lastAmount: number | null = null;
  let lastCurrency: string | null = null;
  let totalSuccessfulPayments = 0;

  const chronological = rows.slice().sort((a, b) => a.paymentDateIso.localeCompare(b.paymentDateIso));

  for (const row of chronological) {
    const currency = (row.currency || "NPR").trim().toUpperCase() || "NPR";
    const amount = Number(row.amountPaid);
    if (!Number.isFinite(amount)) continue;

    if (row.status === "paid" && amount > 0) {
      const bucket = byCurrencyMap.get(currency) ?? { lifetimePaid: 0, successfulPayments: 0 };
      bucket.lifetimePaid += amount;
      bucket.successfulPayments += 1;
      byCurrencyMap.set(currency, bucket);
      totalSuccessfulPayments += 1;
      lastDate = row.paymentDateIso;
      lastAmount = amount;
      lastCurrency = currency;
      continue;
    }

    if (row.status === "refunded" && amount !== 0) {
      const delta = amount < 0 ? amount : -Math.abs(amount);
      const bucket = byCurrencyMap.get(currency) ?? { lifetimePaid: 0, successfulPayments: 0 };
      bucket.lifetimePaid += delta;
      byCurrencyMap.set(currency, bucket);
    }
  }

  const byCurrency = [...byCurrencyMap.entries()]
    .map(([currency, v]) => ({ currency, lifetimePaid: v.lifetimePaid, successfulPayments: v.successfulPayments }))
    .sort((a, b) => a.currency.localeCompare(b.currency));

  const currenciesMixedWithoutConversion = byCurrency.length > 1;
  const lifetimePaidNpr =
    !currenciesMixedWithoutConversion && byCurrency.length === 1 && byCurrency[0]!.currency === "NPR"
      ? byCurrency[0]!.lifetimePaid
      : !currenciesMixedWithoutConversion && byCurrency.length === 0
        ? 0
        : currenciesMixedWithoutConversion
          ? null
          : byCurrency[0]?.currency === "NPR"
            ? byCurrency[0].lifetimePaid
            : null;

  return {
    byCurrency,
    lifetimePaidNpr: lifetimePaidNpr === null && byCurrency.length === 0 ? 0 : lifetimePaidNpr,
    totalSuccessfulPayments,
    lastSuccessfulPaymentDateIso: lastDate,
    lastSuccessfulPaymentAmount: lastAmount,
    lastSuccessfulPaymentCurrency: lastCurrency,
    currenciesMixedWithoutConversion,
  };
}
