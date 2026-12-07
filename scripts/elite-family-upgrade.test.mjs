#!/usr/bin/env node
/**
 * Unit tests for Elite Family Upgrade helpers (no live Supabase).
 * Run: npx tsx --test scripts/elite-family-upgrade.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import * as upgrade from "../src/lib/family-household/elite-upgrade.ts";
import * as i18n from "../src/lib/family-household/elite-upgrade-i18n.ts";
import { MEMBERSHIP_PLAN_PRICE_NPR } from "../src/lib/membership-payment.ts";

const {
  canOwnFamilyHousehold,
  isFamilyEliteRequiredError,
  getEliteMembershipPriceNpr,
  formatEliteMembershipPriceNpr,
  ELITE_MEMBERSHIP_CHECKOUT_HREF,
} = upgrade.default ?? upgrade;

const { getEliteUpgradeCopy } = i18n.default ?? i18n;

test("canOwnFamilyHousehold only allows active Elite access plan", () => {
  assert.equal(canOwnFamilyHousehold("elite"), true);
  assert.equal(canOwnFamilyHousehold("premium"), false);
  assert.equal(canOwnFamilyHousehold("free"), false);
  assert.equal(canOwnFamilyHousehold(null), false);
  assert.equal(canOwnFamilyHousehold(undefined), false);
});

test("isFamilyEliteRequiredError matches server Elite denial messages", () => {
  assert.equal(isFamilyEliteRequiredError("Elite membership required"), true);
  assert.equal(
    isFamilyEliteRequiredError(
      "Real Family Reminder sharing is an Elite household-owner feature. Upgrade to Elite or ask an Elite owner to invite you.",
    ),
    true,
  );
  assert.equal(isFamilyEliteRequiredError("Family changes are paused until the owner renews Elite"), true);
  assert.equal(isFamilyEliteRequiredError("Could not create household (500)"), false);
  assert.equal(isFamilyEliteRequiredError(""), false);
  assert.equal(isFamilyEliteRequiredError(null), false);
});

test("Elite price is sourced from MEMBERSHIP_PLAN_PRICE_NPR (not hardcoded in helper)", () => {
  assert.equal(getEliteMembershipPriceNpr(), MEMBERSHIP_PLAN_PRICE_NPR.elite);
  assert.match(formatEliteMembershipPriceNpr(), /NPR\s[\d,]+/);
  assert.ok(formatEliteMembershipPriceNpr().includes(String(MEMBERSHIP_PLAN_PRICE_NPR.elite)));
});

test("checkout href preselects Elite on the existing membership page", () => {
  assert.equal(ELITE_MEMBERSHIP_CHECKOUT_HREF, "/dashboard/membership?plan=elite#membership-plan-selection");
});

test("Elite upgrade copy supports English and Nepali", () => {
  const en = getEliteUpgradeCopy("en");
  const np = getEliteUpgradeCopy("np");
  assert.equal(en.title, "Upgrade to Elite");
  assert.equal(en.primaryCta, "Upgrade to Elite Now");
  assert.equal(en.benefits.length, 5);
  assert.equal(np.title, "Elite मा अपग्रेड गर्नुहोस्");
  assert.equal(np.primaryCta, "अहिले Elite मा अपग्रेड गर्नुहोस्");
  assert.equal(np.benefits.length, 5);
  assert.equal(getEliteUpgradeCopy("kr").title, en.title);
});
