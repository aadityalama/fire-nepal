import type { MembershipRequestPlan } from "@/lib/membership-payment";

export type ReconcileLedgerSeed = {
  id: string;
  created_at: string;
  plan_type: MembershipRequestPlan | null;
  amount_npr: number;
  membership_request_id: string | null;
  external_ref: string | null;
};

export type ReconcileRequestSeed = {
  id: string;
  created_at: string;
  reviewed_at: string | null;
  plan_type: MembershipRequestPlan;
  amount_npr: number;
  reference: string | null;
  status: "pending" | "approved" | "rejected";
};

export type RequestReconciliation = {
  /** True when this approved request has no FK-linked ledger row. */
  unmatchedApproved: boolean;
  /** Soft signal only — never auto-links or invents cash. */
  possibleDuplicateOfLedgerId: string | null;
  note: string | null;
};

const MS_DAY = 24 * 60 * 60 * 1000;

/**
 * Reconcile membership_requests against revenue_events.
 *
 * Rules:
 * - An approved request is only "verified paid" when a ledger row has membership_request_id = request.id
 *   (or legacy external_ref membership_request:<id>).
 * - Unmatched approved requests are NEVER treated as separate verified cash.
 * - Near-duplicate detection (same plan/amount within 48h of an unlinked/nearby paid ledger row)
 *   is informational only — no auto-insert / no auto-merge.
 */
export function reconcileMembershipRequests(
  requests: ReconcileRequestSeed[],
  ledger: ReconcileLedgerSeed[],
): Map<string, RequestReconciliation> {
  const out = new Map<string, RequestReconciliation>();

  const linkedRequestIds = new Set<string>();
  for (const row of ledger) {
    if (row.membership_request_id) linkedRequestIds.add(row.membership_request_id);
    const ref = row.external_ref?.trim() ?? "";
    const m = /^membership_request:(.+)$/.exec(ref);
    if (m?.[1]) linkedRequestIds.add(m[1]);
  }

  const paidLedger = ledger
    .filter((r) => (Number(r.amount_npr) || 0) > 0)
    .slice()
    .sort((a, b) => a.created_at.localeCompare(b.created_at));

  for (const req of requests) {
    if (req.status !== "approved") {
      out.set(req.id, { unmatchedApproved: false, possibleDuplicateOfLedgerId: null, note: null });
      continue;
    }

    if (linkedRequestIds.has(req.id)) {
      out.set(req.id, {
        unmatchedApproved: false,
        possibleDuplicateOfLedgerId: null,
        note: null,
      });
      continue;
    }

    const amount = Number(req.amount_npr) || 0;
    const anchorIso = req.reviewed_at || req.created_at;
    const anchor = new Date(anchorIso).getTime();

    let possibleDup: string | null = null;
    if (Number.isFinite(anchor)) {
      for (const row of paidLedger) {
        if (row.membership_request_id && row.membership_request_id !== req.id) continue;
        if (row.plan_type && row.plan_type !== req.plan_type) continue;
        if (Math.abs((Number(row.amount_npr) || 0) - amount) > 0.01) continue;
        const t = new Date(row.created_at).getTime();
        if (!Number.isFinite(t)) continue;
        if (Math.abs(t - anchor) <= 2 * MS_DAY) {
          // Prefer unlinked ledger rows as soft-duplicate candidates.
          if (!row.membership_request_id || row.membership_request_id === req.id) {
            possibleDup = row.id;
            break;
          }
        }
      }
      // Second pass: allow linked-to-other nearby same plan/amount as "possible related payment"
      if (!possibleDup) {
        for (const row of paidLedger) {
          if (row.plan_type && row.plan_type !== req.plan_type) continue;
          if (Math.abs((Number(row.amount_npr) || 0) - amount) > 0.01) continue;
          const t = new Date(row.created_at).getTime();
          if (!Number.isFinite(t)) continue;
          if (Math.abs(t - anchor) <= 2 * MS_DAY) {
            possibleDup = row.id;
            break;
          }
        }
      }
    }

    const note = possibleDup
      ? `Approved — Payment verification needed. Possible duplicate or related verified ledger payment (${possibleDup.slice(0, 8)}…). Do not count as separate cash without evidence.`
      : "Approved — Payment verification needed. No matching verified revenue ledger row (membership_request_id / external_ref).";

    out.set(req.id, {
      unmatchedApproved: true,
      possibleDuplicateOfLedgerId: possibleDup,
      note,
    });
  }

  return out;
}
