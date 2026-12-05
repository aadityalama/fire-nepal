/**
 * Member Profile card membership themes — regression guards.
 * Run: node --test scripts/profile-card-theme.test.mjs
 *      npx tsx --test scripts/profile-card-theme.test.mjs
 */
import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { readFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import {
  getProfileCardTheme,
  profileCardCountdownTone,
  resolveProfileCardThemePlan,
  PROFILE_CARD_THEMES,
  FREE_MEMBERSHIP_PALETTE,
  FREE_PRICING_CARD_THEME,
} from "../src/lib/profile-card-theme.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const pageSrc = readFileSync(join(root, "src/components/dashboard/FireMyProfilePage.tsx"), "utf8");
const membershipPageSrc = readFileSync(join(root, "src/components/dashboard/FireMembershipPage.tsx"), "utf8");
const themeSrc = readFileSync(join(root, "src/lib/profile-card-theme.ts"), "utf8");

describe("profile card theme tokens", () => {
  it("defines Free silver graphite colors", () => {
    const free = getProfileCardTheme("free");
    assert.equal(free.id, "free");
    assert.match(free.shell, /#101820/);
    assert.match(free.valueCard, /#293441/);
    assert.match(free.shell, /#64748B/);
    assert.match(free.photoRing, /#CBD5E1/);
    assert.match(free.membershipBadge, /#CBD5E1|#64748B/);
  });

  it("preserves Premium emerald shell classes exactly", () => {
    const premium = getProfileCardTheme("premium");
    assert.equal(premium.id, "premium");
    assert.match(premium.shell, /from-emerald-500\/\[0\.12\]/);
    assert.match(premium.shell, /via-\[#04140f\]\/95/);
    assert.match(premium.shell, /to-\[#020807\]/);
    assert.match(premium.shell, /border-emerald-500\/20/);
    assert.match(premium.photoRing, /border-emerald-300\/30/);
    assert.match(premium.photoRing, /ring-emerald-500\/10/);
  });

  it("defines Elite black & gold luxury colors", () => {
    const elite = getProfileCardTheme("elite");
    assert.equal(elite.id, "elite");
    assert.match(elite.shell, /#18150D/);
    assert.match(elite.valueCard, /#352A12/);
    assert.match(elite.shell, /#D4AF37/);
    assert.match(elite.membershipBadgeIcon, /#F5D77B/);
    assert.match(elite.name, /#FFF4D4/);
    assert.match(elite.photoRing, /#D4AF37/);
  });

  it("exposes all three themes in the catalog", () => {
    assert.deepEqual(Object.keys(PROFILE_CARD_THEMES).sort(), ["elite", "free", "premium"]);
  });
});

describe("resolveProfileCardThemePlan — no Free flash while loading", () => {
  it("uses profile plan while entitlement loads (never empty entitlement Free)", () => {
    assert.equal(
      resolveProfileCardThemePlan({
        entitlementUserId: "",
        entitlementPlan: "free",
        entitlementLoading: true,
        profilePlan: "elite",
      }),
      "elite",
    );
  });

  it("returns null while loading when profile plan is not yet available", () => {
    assert.equal(
      resolveProfileCardThemePlan({
        entitlementUserId: "",
        entitlementPlan: "free",
        entitlementLoading: true,
        profilePlan: null,
      }),
      null,
    );
  });

  it("uses entitlement plan once MembershipService has synced", () => {
    assert.equal(
      resolveProfileCardThemePlan({
        entitlementUserId: "user-1",
        entitlementPlan: "elite",
        entitlementLoading: false,
        profilePlan: "free",
      }),
      "elite",
    );
  });

  it("falls back to profile plan when entitlement has not synced", () => {
    assert.equal(
      resolveProfileCardThemePlan({
        entitlementUserId: "",
        entitlementPlan: "free",
        entitlementLoading: false,
        profilePlan: "premium",
      }),
      "premium",
    );
  });

  it("prefers live entitlement over stale profile plan", () => {
    assert.equal(
      resolveProfileCardThemePlan({
        entitlementUserId: "user-1",
        entitlementPlan: "premium",
        entitlementLoading: false,
        profilePlan: "elite",
      }),
      "premium",
    );
  });
});

describe("countdown warning tones are preserved across themes", () => {
  for (const plan of /** @type {const} */ (["free", "premium", "elite"])) {
    it(`${plan}: keeps amber renewal warning`, () => {
      const tone = profileCardCountdownTone("expiring_soon", getProfileCardTheme(plan));
      assert.match(tone, /amber/);
    });
    it(`${plan}: keeps red expired indicator`, () => {
      const tone = profileCardCountdownTone("expired", getProfileCardTheme(plan));
      assert.match(tone, /red/);
    });
  }
});

describe("FireMyProfilePage wires themes from entitlement only on hero card", () => {
  it("imports profile-card-theme helpers and data-profile-card-theme", () => {
    assert.match(pageSrc, /resolveProfileCardThemePlan/);
    assert.match(pageSrc, /getProfileCardTheme/);
    assert.match(pageSrc, /data-profile-card-theme=\{cardTheme\.id\}/);
    assert.match(pageSrc, /entitlementLoading/);
  });

  it("keeps Profile Summary on default ProfileValueCard (not themed)", () => {
    assert.match(pageSrc, /Profile Summary[\s\S]*ProfileValueCard icon=\{<Globe2/);
    assert.match(pageSrc, /ThemedProfileValueCard theme=\{cardTheme\}/);
  });

  it("does not invent Free while themePlan is unresolved", () => {
    assert.match(pageSrc, /if \(themePlan == null\)/);
    assert.match(pageSrc, /Loading profile\.\.\./);
  });

  it("Elite membership badge still uses Crown icon", () => {
    assert.match(pageSrc, /tier === "elite" \? <Crown/);
  });

  it("theme module documents UI-only scope", () => {
    assert.match(themeSrc, /Member Profile Dashboard hero card only/);
  });
});

describe("Free pricing card reuses Silver / Graphite membership tokens", () => {
  it("exports Free palette matching My Profile Free theme", () => {
    assert.equal(FREE_MEMBERSHIP_PALETTE.background, "#101820");
    assert.equal(FREE_MEMBERSHIP_PALETTE.inner, "#293441");
    assert.equal(FREE_MEMBERSHIP_PALETTE.border, "#64748B");
    assert.equal(FREE_MEMBERSHIP_PALETTE.accent, "#CBD5E1");
    assert.match(FREE_PRICING_CARD_THEME.shell, /#101820/);
    assert.match(FREE_PRICING_CARD_THEME.shell, /#293441/);
    assert.match(FREE_PRICING_CARD_THEME.shell, /#64748B/);
    assert.doesNotMatch(FREE_PRICING_CARD_THEME.shell, /emerald/);
    assert.doesNotMatch(FREE_PRICING_CARD_THEME.buttonCurrent, /emerald/);
    assert.doesNotMatch(FREE_PRICING_CARD_THEME.buttonIdle, /emerald|lime/);
    assert.doesNotMatch(FREE_PRICING_CARD_THEME.check, /emerald/);
  });

  it("Plans & Billing Free pricing card wires FREE_PRICING_CARD_THEME", () => {
    assert.match(membershipPageSrc, /FREE_PRICING_CARD_THEME/);
    assert.match(membershipPageSrc, /data-pricing-card-theme=\{t\}/);
    assert.match(membershipPageSrc, /FREE_PRICING_CARD_THEME\.shellActive/);
    assert.match(membershipPageSrc, /FREE_PRICING_CARD_THEME\.shell/);
    assert.match(membershipPageSrc, /FREE_PRICING_CARD_THEME\.buttonCurrent/);
    assert.match(membershipPageSrc, /FREE_PRICING_CARD_THEME\.buttonIdle/);
    assert.match(membershipPageSrc, /FREE_PRICING_CARD_THEME\.check/);
  });

  it("does not remove emerald styling from Premium pricing card", () => {
    assert.match(membershipPageSrc, /border-emerald-400\/55 bg-gradient-to-b from-emerald-500\/22/);
    assert.match(membershipPageSrc, /from-emerald-500 to-lime-400 text-emerald-950/);
  });
});
