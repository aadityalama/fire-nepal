import "server-only";

import { readFile } from "node:fs/promises";
import path from "node:path";
import { PAYMENT_STATUS_LABEL, PURCHASE_TYPE_LABEL } from "@/lib/membership-billing/status-labels";
import type { BillingHistoryPayment } from "@/lib/membership-billing/types";
import { purchaseTypeLabel } from "@/lib/membership-billing/purchase-type";

export type MembershipReceiptPdfInput = {
  payment: BillingHistoryPayment;
  fullName: string;
  fireNepalId: string | null;
};

function formatNpr(amount: number | null | undefined, currency = "NPR"): string {
  if (amount == null || !Number.isFinite(amount)) return "—";
  const n = Math.round(amount);
  return `${currency} ${new Intl.NumberFormat("en-NP", { maximumFractionDigits: 0 }).format(n)}`;
}

function formatDateTime(iso: string | null): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return new Intl.DateTimeFormat("en", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: "Asia/Kathmandu",
  }).format(d);
}

async function loadLogoDataUrl(): Promise<string | null> {
  try {
    const logoPath = path.join(process.cwd(), "public", "email-logo.png");
    const buf = await readFile(logoPath);
    return `data:image/png;base64,${buf.toString("base64")}`;
  } catch {
    try {
      const logoPath = path.join(process.cwd(), "public", "logo.png");
      const buf = await readFile(logoPath);
      return `data:image/png;base64,${buf.toString("base64")}`;
    } catch {
      return null;
    }
  }
}

/** Build a PDF receipt buffer from a verified server-side payment record. */
export async function buildMembershipReceiptPdf(input: MembershipReceiptPdfInput): Promise<Uint8Array> {
  const { jsPDF } = await import("jspdf");
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  const margin = 16;
  let y = margin;
  const pageW = doc.internal.pageSize.getWidth();
  const maxW = pageW - margin * 2;
  const { payment } = input;

  const line = (text: string, gap = 6, fontSize = 10, color: [number, number, number] = [30, 30, 30]) => {
    doc.setFontSize(fontSize);
    doc.setTextColor(...color);
    const lines = doc.splitTextToSize(text, maxW) as string[];
    for (const ln of lines) {
      if (y > 280) {
        doc.addPage();
        y = margin;
      }
      doc.text(ln, margin, y);
      y += gap;
    }
  };

  const row = (label: string, value: string) => {
    line(`${label}: ${value}`, 6, 10);
  };

  // Header
  doc.setFillColor(4, 20, 15);
  doc.rect(0, 0, pageW, 36, "F");
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(18);
  doc.text("FIRE Nepal", margin, 16);
  doc.setFontSize(11);
  doc.text("Payment Receipt", margin, 24);
  doc.setFontSize(8);
  doc.setTextColor(187, 247, 208);
  doc.text("Verified membership payment record", margin, 31);

  const logo = await loadLogoDataUrl();
  if (logo) {
    try {
      doc.addImage(logo, "PNG", pageW - margin - 18, 8, 16, 16);
    } catch {
      // Logo optional — receipt still valid without image.
    }
  }

  y = 46;
  doc.setTextColor(30, 30, 30);

  line("Official payment receipt", 7, 13);
  line("Generated from verified FIRE Nepal server records. Not a tax invoice.", 5, 8, [100, 100, 100]);
  y += 2;

  row("Member name", input.fullName);
  row("FIRE Nepal ID", input.fireNepalId?.trim() || "Not assigned");
  row("Receipt number", payment.receiptNumber ?? "—");
  row("Transaction reference", payment.transactionId);
  row("Payment date", formatDateTime(payment.paymentDateIso));
  row(
    "Membership plan",
    payment.planPurchased === "elite" ? "Elite" : payment.planPurchased === "premium" ? "Premium" : "—",
  );
  row("Subscription period", payment.subscriptionDurationLabel ?? "—");
  if (payment.periodStartIso || payment.periodEndIso) {
    row(
      "Period dates",
      `${formatDateTime(payment.periodStartIso)} → ${formatDateTime(payment.periodEndIso)}`,
    );
  } else if (payment.historicalEvidenceNote) {
    row("Period dates", "Unavailable for this historical record");
  }
  row("Original amount", formatNpr(payment.originalAmount, payment.currency));
  row("Discount", formatNpr(payment.discountAmount, payment.currency));
  row("Amount paid", formatNpr(payment.amountPaid, payment.currency));
  row("Currency", payment.currency);
  row("Payment method", payment.paymentMethod ?? "—");
  row("Payment reference", payment.paymentReference ?? "—");
  row("Payment status", PAYMENT_STATUS_LABEL[payment.status]);
  row(
    "Purchase type",
    payment.purchaseType ? PURCHASE_TYPE_LABEL[payment.purchaseType] : purchaseTypeLabel(null),
  );

  y += 8;
  doc.setDrawColor(16, 185, 129);
  doc.line(margin, y, pageW - margin, y);
  y += 8;
  line("www.firenepal.com · support@firenepal.com", 5, 8, [100, 100, 100]);
  line("© FIRE Nepal. Computer-generated receipt from verified payment ledger.", 5, 8, [100, 100, 100]);

  const arrayBuffer = doc.output("arraybuffer") as ArrayBuffer;
  return new Uint8Array(arrayBuffer);
}
