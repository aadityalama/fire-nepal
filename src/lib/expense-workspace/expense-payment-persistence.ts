/**
 * Expense payment status persistence helpers.
 *
 * Authoritative store: public.expense_transactions.metadata.workspaceMeta (JSONB).
 * Browser localStorage is a cache only — never the source of truth across devices/domains.
 *
 * Recovery rule (idempotent):
 * - If Supabase already has paidAt → keep server (do not overwrite with stale local).
 * - If Supabase lacks paidAt but local cache has paidAt → push local paidAt once to Supabase.
 * - Never invent paid timestamps or mass-mark overdue expenses as paid.
 */

import type { ExpenseWorkspaceMeta } from "@/lib/expense-workspace-ui";

export const WORKSPACE_META_METADATA_KEY = "workspaceMeta" as const;

export type ExpenseTransactionPaymentMetaSource = {
  local_expense_id: number | null;
  metadata: Record<string, unknown> | null | undefined;
  description?: string | null;
  amount?: number | null;
  transaction_date?: string | null;
};

export type PaymentMetaReconciliationAction =
  | {
      type: "push_local_paid_to_server";
      localExpenseId: number;
      meta: ExpenseWorkspaceMeta;
      reason: "local_has_paidAt_server_missing";
    }
  | {
      type: "keep_server";
      localExpenseId: number;
      meta: ExpenseWorkspaceMeta;
      reason: "server_already_paid" | "server_authoritative_unpaid";
    };

function isIsoDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}/.test(value.trim());
}

function asObject(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

function sanitizePaymentHistory(
  value: unknown,
): Array<{ date: string; amount: number }> | undefined {
  if (!Array.isArray(value)) return undefined;
  const rows = value
    .map((item) => {
      const row = asObject(item);
      if (!row || !isIsoDate(row.date)) return null;
      const amount = typeof row.amount === "number" && Number.isFinite(row.amount) ? row.amount : 0;
      return { date: String(row.date).slice(0, 10), amount: Math.max(0, amount) };
    })
    .filter((item): item is { date: string; amount: number } => Boolean(item));
  return rows.length > 0 ? rows : undefined;
}

function sanitizeReminderHistory(
  value: unknown,
): Array<{ date: string; type: string }> | undefined {
  if (!Array.isArray(value)) return undefined;
  const rows = value
    .map((item) => {
      const row = asObject(item);
      if (!row || !isIsoDate(row.date) || typeof row.type !== "string") return null;
      return { date: String(row.date).slice(0, 10), type: row.type };
    })
    .filter((item): item is { date: string; type: string } => Boolean(item));
  return rows.length > 0 ? rows : undefined;
}

/** Normalize arbitrary metadata blob into ExpenseWorkspaceMeta (or undefined). */
export function extractWorkspaceMetaFromMetadata(
  metadata: Record<string, unknown> | null | undefined,
): ExpenseWorkspaceMeta | undefined {
  if (!metadata) return undefined;
  const nested = asObject(metadata[WORKSPACE_META_METADATA_KEY]) ?? metadata;
  const paidAt = isIsoDate(nested.paidAt)
    ? String(nested.paidAt).slice(0, 10)
    : isIsoDate(metadata.paidAt)
      ? String(metadata.paidAt).slice(0, 10)
      : undefined;
  const dueDate = isIsoDate(nested.dueDate) ? String(nested.dueDate).slice(0, 10) : undefined;
  const cancelled = nested.cancelled === true || metadata.cancelled === true;

  const meta: ExpenseWorkspaceMeta = {
    ...(dueDate ? { dueDate } : {}),
    ...(typeof nested.account === "string" ? { account: nested.account } : {}),
    ...(typeof nested.paymentMethod === "string" ? { paymentMethod: nested.paymentMethod } : {}),
    ...(typeof nested.repeat === "string" ? { repeat: nested.repeat as ExpenseWorkspaceMeta["repeat"] } : {}),
    ...(typeof nested.reminderEnabled === "boolean" ? { reminderEnabled: nested.reminderEnabled } : {}),
    ...(typeof nested.reminderTiming === "string"
      ? { reminderTiming: nested.reminderTiming as ExpenseWorkspaceMeta["reminderTiming"] }
      : {}),
    ...(typeof nested.reminderTime === "string" ? { reminderTime: nested.reminderTime } : {}),
    ...(typeof nested.reminderTimezone === "string" ? { reminderTimezone: nested.reminderTimezone } : {}),
    ...(typeof nested.reminderEmail === "boolean" ? { reminderEmail: nested.reminderEmail } : {}),
    ...(typeof nested.scheduledReminderId === "string"
      ? { scheduledReminderId: nested.scheduledReminderId }
      : {}),
    ...(paidAt ? { paidAt } : {}),
    ...(cancelled ? { cancelled: true } : {}),
    ...(sanitizePaymentHistory(nested.paymentHistory)
      ? { paymentHistory: sanitizePaymentHistory(nested.paymentHistory) }
      : {}),
    ...(sanitizeReminderHistory(nested.reminderHistory)
      ? { reminderHistory: sanitizeReminderHistory(nested.reminderHistory) }
      : {}),
  };

  if (Object.keys(meta).length === 0) return undefined;
  return meta;
}

export function isWorkspaceMetaPaid(meta: ExpenseWorkspaceMeta | undefined): boolean {
  return Boolean(meta?.paidAt) && !meta?.cancelled;
}

/**
 * Write the desired workspace meta blob into transaction metadata.
 * Callers pass the full desired meta (mark/unmark helpers build it).
 * Unrelated metadata keys (notes, source, monthKey, …) are preserved.
 */
export function mergeWorkspaceMetaIntoMetadata(
  existing: Record<string, unknown> | null | undefined,
  meta: ExpenseWorkspaceMeta,
): Record<string, unknown> {
  const base = { ...(existing ?? {}) };
  base[WORKSPACE_META_METADATA_KEY] = meta;

  if (meta.paidAt && !meta.cancelled) {
    base.paidAt = meta.paidAt;
    base.paymentStatus = "paid";
    delete base.cancelled;
  } else {
    delete base.paidAt;
    base.paymentStatus = meta.cancelled ? "cancelled" : "unpaid";
    if (meta.cancelled) base.cancelled = true;
    else delete base.cancelled;
  }

  return base;
}

/**
 * Build hydrated meta map: Supabase rows are authoritative when they contain payment state.
 * Local cache fills gaps for fields still only present locally (e.g. unread notification ids stay local).
 */
export function hydrateWorkspaceMetaFromTransactions(
  rows: ExpenseTransactionPaymentMetaSource[],
  localMeta: Record<number, ExpenseWorkspaceMeta>,
): Record<number, ExpenseWorkspaceMeta> {
  const next: Record<number, ExpenseWorkspaceMeta> = { ...localMeta };

  for (const row of rows) {
    if (row.local_expense_id == null) continue;
    const id = Number(row.local_expense_id);
    if (!Number.isFinite(id)) continue;
    const serverMeta = extractWorkspaceMetaFromMetadata(row.metadata ?? {});
    const local = localMeta[id] ?? {};

    if (!serverMeta) {
      if (local && Object.keys(local).length > 0) next[id] = local;
      continue;
    }

    if (isWorkspaceMetaPaid(serverMeta)) {
      // Server paid wins entirely for payment fields; preserve local reminder cache extras when absent remotely.
      next[id] = {
        ...local,
        ...serverMeta,
        paidAt: serverMeta.paidAt,
        paymentHistory: serverMeta.paymentHistory ?? local.paymentHistory,
      };
      continue;
    }

    if (isWorkspaceMetaPaid(local)) {
      // Local paid + server missing paidAt: keep local paid visible while recovery push runs.
      // Never invent paidAt — only preserve an existing local record for the same local_expense_id.
      next[id] = {
        ...serverMeta,
        ...local,
        paidAt: local.paidAt,
        paymentHistory: local.paymentHistory ?? serverMeta.paymentHistory,
      };
      continue;
    }

    // Both unpaid (or server cancelled): server non-payment fields win.
    next[id] = {
      ...local,
      ...serverMeta,
    };
    if (!serverMeta.paidAt) {
      delete next[id].paidAt;
    }
  }

  return next;
}

/**
 * Plan one-time recovery pushes: local paidAt present, server missing paidAt for same local_expense_id.
 * Does not invent payments or match by fuzzy title alone.
 */
export function planLocalPaidReconciliation(
  rows: ExpenseTransactionPaymentMetaSource[],
  localMeta: Record<number, ExpenseWorkspaceMeta>,
): PaymentMetaReconciliationAction[] {
  const actions: PaymentMetaReconciliationAction[] = [];
  const byLocalId = new Map<number, ExpenseTransactionPaymentMetaSource>();
  for (const row of rows) {
    if (row.local_expense_id == null) continue;
    byLocalId.set(Number(row.local_expense_id), row);
  }

  for (const [rawId, local] of Object.entries(localMeta)) {
    const localExpenseId = Number(rawId);
    if (!Number.isFinite(localExpenseId)) continue;
    const row = byLocalId.get(localExpenseId);
    if (!row) continue;

    const serverMeta = extractWorkspaceMetaFromMetadata(row.metadata ?? {});
    if (isWorkspaceMetaPaid(serverMeta)) {
      actions.push({
        type: "keep_server",
        localExpenseId,
        meta: serverMeta!,
        reason: "server_already_paid",
      });
      continue;
    }

    if (isWorkspaceMetaPaid(local)) {
      actions.push({
        type: "push_local_paid_to_server",
        localExpenseId,
        meta: {
          ...(serverMeta ?? {}),
          ...local,
          paidAt: local.paidAt,
          paymentHistory: local.paymentHistory ?? serverMeta?.paymentHistory,
        },
        reason: "local_has_paidAt_server_missing",
      });
      continue;
    }

    actions.push({
      type: "keep_server",
      localExpenseId,
      meta: serverMeta ?? local,
      reason: "server_authoritative_unpaid",
    });
  }

  return actions;
}

export function buildMarkPaidMeta(
  existing: ExpenseWorkspaceMeta | undefined,
  paidAt: string,
  amountNpr: number,
): ExpenseWorkspaceMeta {
  const safePaidAt = paidAt.slice(0, 10);
  return {
    ...(existing ?? {}),
    paidAt: safePaidAt,
    cancelled: undefined,
    paymentHistory: [...(existing?.paymentHistory ?? []), { date: safePaidAt, amount: Math.max(0, amountNpr) }],
  };
}

export function buildUnmarkPaidMeta(existing: ExpenseWorkspaceMeta | undefined): ExpenseWorkspaceMeta {
  const { paidAt: _paidAt, ...rest } = existing ?? {};
  void _paidAt;
  return { ...rest };
}
