/**
 * Family Workspace UI helpers — reminder sorting / member labels.
 * Run: npx tsx --test scripts/family-workspace-ui.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";

const {
  countUpcomingSharedReminders,
  memberDisplayLabel,
  memberInitials,
  nextSharedReminders,
  sortSharedRemindersByDue,
} = await import("../src/lib/family-household/workspace-ui.ts");

function rem(partial) {
  return {
    shareId: partial.shareId ?? partial.reminderId,
    reminderId: partial.reminderId,
    title: partial.title,
    amountNpr: partial.amountNpr ?? null,
    dueDate: partial.dueDate,
    dueTime: partial.dueTime ?? "09:00",
    timezone: "Asia/Kathmandu",
    repeatFrequency: "monthly",
    paymentStatus: partial.paymentStatus ?? "scheduled",
    canEdit: false,
    canMarkPaid: true,
    autoNotifyFamily: false,
    ownerUserId: "u1",
  };
}

test("sortSharedRemindersByDue orders by date then time then title", () => {
  const sorted = sortSharedRemindersByDue([
    rem({ reminderId: "c", title: "B", dueDate: "2026-04-02", dueTime: "10:00" }),
    rem({ reminderId: "a", title: "A", dueDate: "2026-04-01", dueTime: "11:00" }),
    rem({ reminderId: "b", title: "Z", dueDate: "2026-04-01", dueTime: "09:00" }),
  ]);
  assert.deepEqual(
    sorted.map((r) => r.reminderId),
    ["b", "a", "c"],
  );
});

test("nextSharedReminders returns earliest three", () => {
  const next = nextSharedReminders(
    [
      rem({ reminderId: "4", title: "D", dueDate: "2026-05-04" }),
      rem({ reminderId: "1", title: "A", dueDate: "2026-05-01" }),
      rem({ reminderId: "3", title: "C", dueDate: "2026-05-03" }),
      rem({ reminderId: "2", title: "B", dueDate: "2026-05-02" }),
    ],
    3,
  );
  assert.deepEqual(
    next.map((r) => r.reminderId),
    ["1", "2", "3"],
  );
});

test("countUpcomingSharedReminders excludes overdue", () => {
  const n = countUpcomingSharedReminders([
    rem({ reminderId: "1", title: "A", dueDate: "2026-01-01", paymentStatus: "overdue" }),
    rem({ reminderId: "2", title: "B", dueDate: "2026-06-01", paymentStatus: "upcoming" }),
    rem({ reminderId: "3", title: "C", dueDate: "2026-07-01", paymentStatus: "scheduled" }),
  ]);
  assert.equal(n, 2);
});

test("memberDisplayLabel never returns UUID-like ids", () => {
  assert.equal(memberDisplayLabel("Aarav Lama", null), "Aarav Lama");
  assert.equal(memberDisplayLabel(null, "parent@example.com"), "parent");
  assert.equal(memberDisplayLabel(null, null), "Family member");
  assert.equal(memberDisplayLabel("", "  "), "Family member");
});

test("memberInitials prefers name parts", () => {
  assert.equal(memberInitials("Aarav Lama", null), "AL");
  assert.equal(memberInitials(null, "nisha@example.com"), "NI");
  assert.equal(memberInitials(null, null), "FM");
});
