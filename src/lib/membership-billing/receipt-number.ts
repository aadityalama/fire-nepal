/** Deterministic FIRE Nepal receipt number from a ledger UUID. */
export function deriveReceiptNumber(ledgerId: string): string {
  const compact = ledgerId.replace(/-/g, "").toUpperCase();
  const body = compact.slice(0, 12) || compact.padEnd(12, "0");
  return `FN-RCP-${body}`;
}

export function resolveReceiptNumber(stored: string | null | undefined, ledgerId: string): string {
  const trimmed = typeof stored === "string" ? stored.trim() : "";
  if (trimmed.length > 0) return trimmed;
  return deriveReceiptNumber(ledgerId);
}
