/**
 * Expense payment status persistence / reconciliation helpers.
 * Verifies Supabase metadata is treated as authoritative and local-only paidAt
 * can be recovered without inventing payments or overwriting server paid state.
 */
import assert from "node:assert/strict";
import { test } from "node:test";

import {
  buildMarkPaidMeta,
  buildUnmarkPaidMeta,
  extractWorkspaceMetaFromMetadata,
  hydrateWorkspaceMetaFromTransactions,
  isWorkspaceMetaPaid,
  mergeWorkspaceMetaIntoMetadata,
  planLocalPaidReconciliation,
} from "../src/lib/expense-workspace/expense-payment-persistence.ts";

test("extractWorkspaceMetaFromMetadata reads nested workspaceMeta paidAt", () => {
  const meta = extractWorkspaceMetaFromMetadata({
    notes: "wifi",
    workspaceMeta: { paidAt: "2026-12-01", dueDate: "2026-09-08" },
  });
  assert.equal(meta?.paidAt, "2026-12-01");
  assert.equal(meta?.dueDate, "2026-09-08");
  assert.equal(isWorkspaceMetaPaid(meta), true);
});

test("mergeWorkspaceMetaIntoMetadata preserves unrelated keys and mirrors paid status", () => {
  const merged = mergeWorkspaceMetaIntoMetadata(
    { notes: "keep-me", source: "workspace_add", monthKey: "2026-08" },
    { paidAt: "2026-12-01", dueDate: "2026-08-05" },
  );
  assert.equal(merged.notes, "keep-me");
  assert.equal(merged.source, "workspace_add");
  assert.equal(merged.paidAt, "2026-12-01");
  assert.equal(merged.paymentStatus, "paid");
  assert.equal(merged.workspaceMeta.paidAt, "2026-12-01");
});

test("unmark clears mirrored paidAt while keeping other metadata", () => {
  const paid = mergeWorkspaceMetaIntoMetadata({ notes: "x" }, { paidAt: "2026-12-01", dueDate: "2026-08-05" });
  const unpaidMeta = buildUnmarkPaidMeta(paid.workspaceMeta);
  const merged = mergeWorkspaceMetaIntoMetadata(paid, unpaidMeta);
  assert.equal(merged.notes, "x");
  assert.equal(merged.paidAt, undefined);
  assert.equal(merged.paymentStatus, "unpaid");
  assert.equal(merged.workspaceMeta.paidAt, undefined);
  assert.equal(isWorkspaceMetaPaid(merged.workspaceMeta), false);
});

test("hydrate prefers server paidAt over local unpaid/stale state", () => {
  const rows = [
    {
      local_expense_id: 1,
      metadata: { workspaceMeta: { paidAt: "2026-12-01", dueDate: "2026-08-05" } },
    },
  ];
  const local = {
    1: { dueDate: "2026-08-05" }, // local missing paid
  };
  const hydrated = hydrateWorkspaceMetaFromTransactions(rows, local);
  assert.equal(hydrated[1].paidAt, "2026-12-01");
});

test("hydrate keeps local paidAt when server missing paidAt so recovery can run", () => {
  const rows = [
    {
      local_expense_id: 2,
      metadata: { workspaceMeta: { dueDate: "2026-09-01" }, paymentStatus: "unpaid" },
    },
  ];
  const local = {
    2: { paidAt: "2026-12-01", dueDate: "2026-09-01" },
  };
  const hydrated = hydrateWorkspaceMetaFromTransactions(rows, local);
  assert.equal(hydrated[2].paidAt, "2026-12-01");
});

test("reconciliation plans push only when local has paidAt and server does not", () => {
  const rows = [
    { local_expense_id: 10, metadata: { workspaceMeta: { dueDate: "2026-08-05" } } },
    {
      local_expense_id: 11,
      metadata: { workspaceMeta: { paidAt: "2026-11-01", dueDate: "2026-09-01" } },
    },
    { local_expense_id: 12, metadata: { workspaceMeta: { dueDate: "2026-09-08" } } },
  ];
  const local = {
    10: { paidAt: "2026-12-01", dueDate: "2026-08-05", paymentHistory: [{ date: "2026-12-01", amount: 10000 }] },
    11: { paidAt: "2026-10-01", dueDate: "2026-09-01" }, // stale local — server already paid
    12: { dueDate: "2026-09-08" }, // unpaid both sides
  };

  const actions = planLocalPaidReconciliation(rows, local);
  const pushes = actions.filter((a) => a.type === "push_local_paid_to_server");
  const keeps = actions.filter((a) => a.type === "keep_server");

  assert.equal(pushes.length, 1);
  assert.equal(pushes[0].localExpenseId, 10);
  assert.equal(pushes[0].meta.paidAt, "2026-12-01");
  assert.ok(keeps.some((a) => a.localExpenseId === 11 && a.reason === "server_already_paid"));
  assert.ok(keeps.some((a) => a.localExpenseId === 12 && a.reason === "server_authoritative_unpaid"));
});

test("reconciliation never invents payments for overdue rows without local paidAt", () => {
  const rows = [
    { local_expense_id: 20, metadata: {}, description: "Cursor Payments", amount: 10000, transaction_date: "2026-08-05" },
    { local_expense_id: 21, metadata: {}, description: "WiFi Home Kathmandu", amount: 12000, transaction_date: "2026-09-08" },
  ];
  const actions = planLocalPaidReconciliation(rows, {});
  assert.equal(actions.filter((a) => a.type === "push_local_paid_to_server").length, 0);
});

test("buildMarkPaidMeta appends payment history without fabricating dates", () => {
  const next = buildMarkPaidMeta({ dueDate: "2026-08-05" }, "2026-12-08", 10000);
  assert.equal(next.paidAt, "2026-12-08");
  assert.deepEqual(next.paymentHistory, [{ date: "2026-12-08", amount: 10000 }]);
});

test("fixture five paid local rows produce five recovery pushes when server unpaid", () => {
  const fixtures = [
    [1001, "2026-08-05", 10000],
    [1002, "2026-08-12", 28000],
    [1003, "2026-09-01", 50000],
    [1004, "2026-09-08", 12000],
    [1005, "2026-09-15", 10000],
  ];
  const rows = fixtures.map(([id, date]) => ({
    local_expense_id: id,
    metadata: { workspaceMeta: { dueDate: date } },
    transaction_date: date,
  }));
  const local = Object.fromEntries(
    fixtures.map(([id, date, amount]) => [
      id,
      { paidAt: "2026-12-01", dueDate: date, paymentHistory: [{ date: "2026-12-01", amount }] },
    ]),
  );
  const pushes = planLocalPaidReconciliation(rows, local).filter((a) => a.type === "push_local_paid_to_server");
  assert.equal(pushes.length, 5);
  assert.equal(
    pushes.reduce((sum, action) => sum + (action.meta.paymentHistory?.[0]?.amount ?? 0), 0),
    110_000,
  );
});
