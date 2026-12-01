#!/usr/bin/env node
/**
 * Edit-reminder scheduling sync + patch mapping tests (no live Supabase/Resend).
 * Run: npx tsx --test scripts/reminder-edit-update.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import * as module_242 from "../src/lib/scheduled-reminders/api-mapper.ts";
const { reminderPatchToUpdate } = module_242.default ?? module_242;
import * as module_328 from "../src/lib/scheduled-reminders/schedule-logic.ts";
const {
  formatNextSendLabel,
  nextTheoreticalEmailUtc,
  patchAffectsReminderSchedule,
} = module_328.default ?? module_328;

test("reminderPatchToUpdate sets updated_at and never writes identity/paid columns", () => {
  const update = reminderPatchToUpdate({
    title: "  Electricity bill  ",
    amountNpr: 4500,
    dueDate: "2026-12-01",
    dueTime: "09:30:00",
    timezone: "Asia/Seoul",
    email: "  User@Example.com ",
    repeatFrequency: "monthly",
    notifyAtDueTime: true,
    notifyOverdue: true,
    sharedWithFamily: false,
  });

  assert.equal(update.title, "Electricity bill");
  assert.equal(update.amount, 4500);
  assert.equal(update.due_date, "2026-12-01");
  assert.equal(update.due_time, "09:30");
  assert.equal(update.timezone, "Asia/Seoul");
  assert.equal(update.email, "user@example.com");
  assert.equal(update.repeat_frequency, "monthly");
  assert.equal(update.shared_with_family, false);
  assert.ok(typeof update.updated_at === "string" && update.updated_at.length > 0);
  assert.equal("user_id" in update, false);
  assert.equal("created_at" in update, false);
  assert.equal("is_completed" in update, false);
  assert.equal("last_email_sent_at" in update, false);
});

test("patchAffectsReminderSchedule detects schedule-critical edits only", () => {
  assert.equal(patchAffectsReminderSchedule({ title: "x" }), false);
  assert.equal(patchAffectsReminderSchedule({ amountNpr: 1 }), false);
  assert.equal(patchAffectsReminderSchedule({ dueDate: "2026-12-01" }), true);
  assert.equal(patchAffectsReminderSchedule({ dueTime: "10:00" }), true);
  assert.equal(patchAffectsReminderSchedule({ timezone: "Asia/Kathmandu" }), true);
  assert.equal(patchAffectsReminderSchedule({ email: "a@b.com" }), true);
  assert.equal(patchAffectsReminderSchedule({ repeatFrequency: "yearly" }), true);
  assert.equal(patchAffectsReminderSchedule({ notify1DayBefore: true }), true);
});

test("editing due date/time/timezone recalculates next email without duplicating reminder identity", () => {
  const base = {
    dueDate: "2026-12-15",
    dueTime: "09:00",
    timezone: "Asia/Kathmandu",
    repeatFrequency: "monthly",
    notify7DaysBefore: false,
    notify3DaysBefore: false,
    notify1DayBefore: false,
    notifyAtDueTime: true,
    notifyOverdue: true,
  };
  const from = new Date("2026-11-01T00:00:00.000Z");
  const before = nextTheoreticalEmailUtc(base, from);
  assert.ok(before);

  const afterDate = nextTheoreticalEmailUtc({ ...base, dueDate: "2026-12-20" }, from);
  assert.ok(afterDate);
  assert.notEqual(before.toISOString(), afterDate.toISOString());

  const afterTz = nextTheoreticalEmailUtc({ ...base, timezone: "Asia/Seoul" }, from);
  assert.ok(afterTz);
  assert.notEqual(before.toISOString(), afterTz.toISOString());

  const afterTime = nextTheoreticalEmailUtc({ ...base, dueTime: "18:00" }, from);
  assert.ok(afterTime);
  assert.notEqual(before.toISOString(), afterTime.toISOString());

  const label = formatNextSendLabel(afterTz, "Asia/Seoul");
  assert.match(label, /2026/);
  assert.notEqual(label, "No upcoming email");
});

test("yearly and monthly recurrence keep independent next-fire anchors after edit", () => {
  const from = new Date("2026-03-01T00:00:00.000Z");
  const monthly = nextTheoreticalEmailUtc(
    {
      dueDate: "2026-03-10",
      dueTime: "09:00",
      timezone: "UTC",
      repeatFrequency: "monthly",
      notify7DaysBefore: false,
      notify3DaysBefore: false,
      notify1DayBefore: false,
      notifyAtDueTime: true,
      notifyOverdue: false,
    },
    from,
  );
  const yearly = nextTheoreticalEmailUtc(
    {
      dueDate: "2026-03-10",
      dueTime: "09:00",
      timezone: "UTC",
      repeatFrequency: "yearly",
      notify7DaysBefore: false,
      notify3DaysBefore: false,
      notify1DayBefore: false,
      notifyAtDueTime: true,
      notifyOverdue: false,
    },
    from,
  );
  assert.ok(monthly);
  assert.ok(yearly);
  assert.equal(monthly.toISOString(), yearly.toISOString());

  const monthlyNextCycle = nextTheoreticalEmailUtc(
    {
      dueDate: "2026-04-10",
      dueTime: "09:00",
      timezone: "UTC",
      repeatFrequency: "monthly",
      notify7DaysBefore: false,
      notify3DaysBefore: false,
      notify1DayBefore: false,
      notifyAtDueTime: true,
      notifyOverdue: false,
    },
    from,
  );
  assert.ok(monthlyNextCycle);
  assert.notEqual(monthly.toISOString(), monthlyNextCycle.toISOString());
});
