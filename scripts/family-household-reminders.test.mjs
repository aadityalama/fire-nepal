#!/usr/bin/env node
/**
 * Unit tests for Smart Family Reminder sharing / notify filters (no live Supabase/Resend).
 * Run: npx tsx --test scripts/family-household-reminders.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import * as module_258 from "../src/lib/family-household/policy.ts";
const { familyReminderEliteOwnerRequired, ownerMayManageFamilyReminders, normalizeInviteEmail, isValidInviteEmail } = module_258.default ?? module_258;
import * as module_421 from "../src/lib/family-household/tokens.ts";
const { hashInviteToken, generateInviteToken } = module_421.default ?? module_421;
import * as module_515 from "../src/lib/family-household/yellow-window.ts";
const { filterRemindersForFamilyPing, sumUpcomingAmountsNpr } = module_515.default ?? module_515;
import * as module_631 from "../src/lib/family-household/db-errors.ts";
const {
  FAMILY_SCHEMA_UNAVAILABLE_USER_MESSAGE,
  familyHouseholdErrorStatus,
  formatFamilyHouseholdDbError,
  isFamilyHouseholdSchemaMissingError,
} = module_631.default ?? module_631;

test("invite email normalization and validation", () => {
  assert.equal(normalizeInviteEmail("  A@B.Com "), "a@b.com");
  assert.equal(isValidInviteEmail("a@b.com"), true);
  assert.equal(isValidInviteEmail("not-an-email"), false);
});

test("invite tokens hash stably and raw differs each generation", () => {
  const a = generateInviteToken();
  const b = generateInviteToken();
  assert.notEqual(a.raw, b.raw);
  assert.equal(hashInviteToken(a.raw), a.hash);
  assert.equal(a.hash.length, 64);
});

test("Elite owner gate respects env override", () => {
  const prev = process.env.FAMILY_REMINDERS_REQUIRE_ELITE;
  process.env.FAMILY_REMINDERS_REQUIRE_ELITE = "false";
  assert.equal(familyReminderEliteOwnerRequired(), false);
  assert.equal(ownerMayManageFamilyReminders({ accessPlan: "free" }).allowed, true);
  process.env.FAMILY_REMINDERS_REQUIRE_ELITE = "true";
  assert.equal(familyReminderEliteOwnerRequired(), true);
  assert.equal(ownerMayManageFamilyReminders({ accessPlan: "premium" }).allowed, false);
  assert.equal(ownerMayManageFamilyReminders({ accessPlan: "elite" }).allowed, true);
  if (prev === undefined) delete process.env.FAMILY_REMINDERS_REQUIRE_ELITE;
  else process.env.FAMILY_REMINDERS_REQUIRE_ELITE = prev;
});

test("family ping filter includes overdue + yellow window and excludes far-future/paid", () => {
  const now = new Date("2026-11-28T12:00:00.000Z");
  const rows = [
    {
      shareId: "s1",
      reminderId: "r1",
      title: "Overdue rent",
      amountNpr: 25000,
      dueDate: "2026-11-20",
      dueTime: "09:00",
      timezone: "UTC",
      repeatFrequency: "monthly",
      isCompleted: false,
      isArchived: false,
      canEdit: false,
      canMarkPaid: true,
      autoNotifyFamily: false,
      ownerUserId: "u1",
    },
    {
      shareId: "s2",
      reminderId: "r2",
      title: "Upcoming school",
      amountNpr: 10000,
      dueDate: "2026-12-02",
      dueTime: "09:00",
      timezone: "UTC",
      repeatFrequency: "yearly",
      isCompleted: false,
      isArchived: false,
      canEdit: false,
      canMarkPaid: true,
      autoNotifyFamily: false,
      ownerUserId: "u1",
    },
    {
      shareId: "s3",
      reminderId: "r3",
      title: "Far future",
      amountNpr: 5000,
      dueDate: "2027-06-01",
      dueTime: "09:00",
      timezone: "UTC",
      repeatFrequency: "monthly",
      isCompleted: false,
      isArchived: false,
      canEdit: false,
      canMarkPaid: true,
      autoNotifyFamily: false,
      ownerUserId: "u1",
    },
    {
      shareId: "s4",
      reminderId: "r4",
      title: "Paid once",
      amountNpr: 1000,
      dueDate: "2026-11-20",
      dueTime: "09:00",
      timezone: "UTC",
      repeatFrequency: "once",
      isCompleted: true,
      isArchived: false,
      canEdit: false,
      canMarkPaid: true,
      autoNotifyFamily: false,
      ownerUserId: "u1",
    },
  ];

  const filtered = filterRemindersForFamilyPing(rows, { now, yellowWindowDays: 10 });
  assert.equal(filtered.length, 2);
  assert.deepEqual(
    filtered.map((r) => r.reminderId).sort(),
    ["r1", "r2"],
  );
  assert.equal(sumUpcomingAmountsNpr(filtered), 35000);
});

test("schema-missing errors stay user-friendly and hide migration filenames", () => {
  const raw =
    'Could not find the table \'public.family_households\' in the schema cache';
  assert.equal(isFamilyHouseholdSchemaMissingError(raw), true);
  const prev = console.error;
  const logs = [];
  console.error = (...args) => {
    logs.push(args.map(String).join(" "));
  };
  try {
    const msg = formatFamilyHouseholdDbError(raw);
    assert.equal(msg, FAMILY_SCHEMA_UNAVAILABLE_USER_MESSAGE);
    assert.equal(msg.includes("20261128120000"), false);
    assert.equal(msg.toLowerCase().includes("migration"), false);
    assert.ok(logs.some((line) => line.includes("20261128120000_family_household_reminders.sql")));
    assert.equal(familyHouseholdErrorStatus(new Error(msg)), 503);
  } finally {
    console.error = prev;
  }
});

test("non-schema DB errors pass through unchanged", () => {
  assert.equal(formatFamilyHouseholdDbError("duplicate key value"), "duplicate key value");
  assert.equal(familyHouseholdErrorStatus(Object.assign(new Error("Nope"), { status: 403 })), 403);
});
