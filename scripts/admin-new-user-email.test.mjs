#!/usr/bin/env node
/**
 * Unit tests for admin + welcome registration notification emails.
 * Run: npx tsx --test scripts/admin-new-user-email.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  ADMIN_NEW_USER_EMAIL_SUBJECT,
  adminMemberDetailsUrl,
  adminPanelUrl,
  buildAdminNewUserEmail,
  buildAdminNewUserEmailSubject,
  formatRegistrationDate,
  formatRegistrationDateTime,
  formatRegistrationTimeWithTz,
  resolveAdminNewUserLogoUrl,
} from "../src/lib/admin-new-user-email/email-templates.ts";
import {
  getRegistrationDeliveryDiagnostics,
  isAdminNotificationProductionEnv,
  isRealOrTestDeliveryMode,
  readEmailEnv,
  resolveAdminNotificationDelivery,
  resolveWelcomeNotificationDelivery,
} from "../src/lib/admin-new-user-email/env.ts";
import {
  buildUserWelcomeEmail,
  buildWelcomeFeatureCatalog,
  USER_WELCOME_EMAIL_SUBJECT,
  WELCOME_EMAIL_ROUTES,
  welcomeAppUrl,
} from "../src/lib/admin-new-user-email/welcome-email-templates.ts";
import { registrationNotificationIdempotencyKey } from "../src/lib/admin-new-user-email/notification-types.ts";
import {
  canReopenOutboxForCurrentDelivery,
  isEligibleForRegistrationEnqueue,
  isMockOutboxDelivery,
  isPreviewTestOutboxDelivery,
} from "../src/lib/admin-new-user-email/outbox.ts";
import {
  getAuthRuntimeOrigin,
  getSiteOriginForServerAuthRedirect,
} from "../src/lib/public-site-url.ts";

const SAMPLE_STATS = {
  totalRegisteredMembers: 120,
  newMembersToday: 2,
  newMembersThisMonth: 15,
  totalFreeMembers: 100,
  totalPremiumMembers: 15,
  totalEliteMembers: 5,
};

test("adminPanelUrl points at /admin", () => {
  assert.equal(adminPanelUrl("https://www.firenepal.com"), "https://www.firenepal.com/admin");
});

test("adminMemberDetailsUrl points at authenticated admin member route", () => {
  assert.equal(
    adminMemberDetailsUrl("11111111-2222-4333-8444-555555555555", "https://www.firenepal.com"),
    "https://www.firenepal.com/admin/members/11111111-2222-4333-8444-555555555555",
  );
});

test("resolveAdminNewUserLogoUrl prefers FIRE_NEPAL_LOGO_URL then email-logo asset", () => {
  const prev = process.env.FIRE_NEPAL_LOGO_URL;
  delete process.env.FIRE_NEPAL_LOGO_URL;
  assert.equal(resolveAdminNewUserLogoUrl("https://www.firenepal.com"), "https://www.firenepal.com/email-logo.png");
  process.env.FIRE_NEPAL_LOGO_URL = "https://cdn.example.com/logo.png";
  assert.equal(resolveAdminNewUserLogoUrl("https://www.firenepal.com"), "https://cdn.example.com/logo.png");
  if (prev === undefined) delete process.env.FIRE_NEPAL_LOGO_URL;
  else process.env.FIRE_NEPAL_LOGO_URL = prev;
});

test("admin subject includes full name and FIRE Nepal ID", () => {
  assert.equal(
    buildAdminNewUserEmailSubject("Ram Bahadur", "FN-2026-000042"),
    "🎉 New Member Joined FIRE Nepal | Ram Bahadur | FN-2026-000042",
  );
  assert.match(ADMIN_NEW_USER_EMAIL_SUBJECT, /New Member Joined FIRE Nepal/);
});

test("welcome email subject and Nepali copy + membership card + CTAs", () => {
  const built = buildUserWelcomeEmail({
    fullName: "Sita Sharma",
    fireNepalId: "FN-2026-000128",
    membershipPlanLabel: "Free",
    membershipStatusLabel: "Free",
    memberSinceDate: "Dec 7, 2026",
    logoUrl: "https://www.firenepal.com/email-logo.png",
    startJourneyUrl: "https://www.firenepal.com/onboarding",
    membershipPlansUrl: "https://www.firenepal.com/dashboard/membership",
    supportUrl: "https://www.firenepal.com/contact",
    profileUrl: "https://www.firenepal.com/dashboard/profile",
    incomeUrl: "https://www.firenepal.com/cashflow-dashboard",
    budgetUrl: "https://www.firenepal.com/budget",
    goalsUrl: "https://www.firenepal.com/goals",
    fireJourneyUrl: "https://www.firenepal.com/fire-planning",
    features: buildWelcomeFeatureCatalog(),
    siteOrigin: "https://www.firenepal.com",
  });

  assert.equal(built.subject, USER_WELCOME_EMAIL_SUBJECT);
  assert.match(built.html, /हार्दिक स्वागत छ, Sita Sharma!/);
  assert.match(built.html, /आर्थिक स्वतन्त्रतातर्फको तपाईंको नयाँ यात्रा आजबाट सुरु भएको छ।/);
  assert.match(built.html, /FN-2026-000128/);
  assert.match(built.html, /Digital Membership Card/);
  assert.match(built.html, /Discover FIRE Nepal/);
  assert.match(built.html, /FIRE AI Assistant/);
  assert.match(built.html, /FIRE Biz/);
  assert.match(built.html, />Elite</);
  assert.match(built.html, /Start My FIRE Journey/);
  assert.match(built.html, /Explore Premium/);
  assert.match(built.html, /Contact Support/);
  assert.match(built.html, /\/onboarding/);
  assert.match(built.html, /\/dashboard\/membership/);
  assert.match(built.html, /\/contact/);
  assert.match(built.html, /कमाउनुहोस्। बचत गर्नुहोस्। लगानी गर्नुहोस्। स्वतन्त्र बन्नुहोस्।/);
  assert.doesNotMatch(built.html, /password\s*[:=]/i);
  assert.doesNotMatch(built.html, /\botp\b/i);

  assert.match(built.text, /FIRE Nepal ID: FN-2026-000128/);
  assert.match(built.text, /Start My FIRE Journey:/);
});

test("welcome feature catalog uses verified app routes", () => {
  const features = buildWelcomeFeatureCatalog();
  assert.ok(features.some((f) => f.hrefPath === WELCOME_EMAIL_ROUTES.fireAi));
  assert.equal(welcomeAppUrl("/budget", "https://www.firenepal.com"), "https://www.firenepal.com/budget");
});

test("idempotency keys are notification-type specific", () => {
  assert.equal(
    registrationNotificationIdempotencyKey("admin_new_member", "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"),
    "admin-new-member:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  );
  assert.equal(
    registrationNotificationIdempotencyKey("user_welcome", "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"),
    "user-welcome:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
  );
});

test("age-based enqueue window removed; valid created_at is eligible at any age", () => {
  const now = Date.parse("2026-12-07T03:00:00.000Z");
  assert.equal(isEligibleForRegistrationEnqueue("2026-12-07T02:00:00.000Z", now), true);
  assert.equal(isEligibleForRegistrationEnqueue("2026-12-06T02:00:00.000Z", now), true);
  assert.equal(isEligibleForRegistrationEnqueue("2020-01-01T00:00:00.000Z", now), true);
  assert.equal(isEligibleForRegistrationEnqueue(null, now), false);
  assert.equal(isEligibleForRegistrationEnqueue("not-a-date", now), false);
});

test("new-user admin email includes member fields, community stats, and dual CTAs", () => {
  const registeredAt = "2026-08-21T05:30:00.000Z";
  const built = buildAdminNewUserEmail({
    fullName: "Ram Bahadur",
    fireNepalId: "FN-2026-000042",
    email: "ram@example.com",
    membershipPlanLabel: "Free",
    registrationDate: formatRegistrationDate(registeredAt),
    registrationTimeWithTz: formatRegistrationTimeWithTz(registeredAt),
    emailVerificationStatus: "Pending verification",
    registrationMethod: "Email / Password",
    memberDetailsUrl: "https://www.firenepal.com/admin/members/11111111-2222-4333-8444-555555555555",
    adminDashboardUrl: "https://www.firenepal.com/admin",
    logoUrl: "https://www.firenepal.com/email-logo.png",
    communityStats: SAMPLE_STATS,
  });

  assert.equal(built.subject, "🎉 New Member Joined FIRE Nepal | Ram Bahadur | FN-2026-000042");
  assert.match(built.html, /New Member Joined/);
  assert.match(built.html, /FN-2026-000042/);
  assert.match(built.html, /View Member Details/);
  assert.match(built.html, /Open Admin Dashboard/);
  assert.doesNotMatch(built.html, /password\s*[:=]/i);
  assert.ok(formatRegistrationDateTime(registeredAt).length > 0);
});

test("new-user admin email escapes HTML in user-controlled fields", () => {
  const built = buildAdminNewUserEmail({
    fullName: `<script>alert(1)</script>`,
    fireNepalId: `FN-"><img src=x onerror=alert(1)>`,
    email: `evil@example.com`,
    membershipPlanLabel: `Free<script>`,
    registrationDate: "Aug 21, 2026",
    registrationTimeWithTz: "11:15 AM (Asia/Kathmandu)",
    emailVerificationStatus: "Verified",
    registrationMethod: "Email / Password",
    memberDetailsUrl: "https://www.firenepal.com/admin/members/x",
    adminDashboardUrl: "https://www.firenepal.com/admin",
    logoUrl: "https://www.firenepal.com/email-logo.png",
    communityStats: SAMPLE_STATS,
  });
  assert.doesNotMatch(built.html, /<script>/);
  assert.match(built.html, /&lt;script&gt;/);
});

test("preview environments never use production admin inbox; welcome uses mock/test", () => {
  const prev = {
    VERCEL_ENV: process.env.VERCEL_ENV,
    ADMIN_NOTIFICATION_EMAIL: process.env.ADMIN_NOTIFICATION_EMAIL,
    ADMIN_NOTIFICATION_TEST_EMAIL: process.env.ADMIN_NOTIFICATION_TEST_EMAIL,
    USER_WELCOME_TEST_EMAIL: process.env.USER_WELCOME_TEST_EMAIL,
    ADMIN_NOTIFICATION_FORCE_PRODUCTION: process.env.ADMIN_NOTIFICATION_FORCE_PRODUCTION,
    RESEND_API_KEY: process.env.RESEND_API_KEY,
  };

  try {
    process.env.VERCEL_ENV = "preview";
    process.env.ADMIN_NOTIFICATION_EMAIL = "prod-admin@example.com";
    delete process.env.ADMIN_NOTIFICATION_TEST_EMAIL;
    delete process.env.USER_WELCOME_TEST_EMAIL;
    delete process.env.ADMIN_NOTIFICATION_FORCE_PRODUCTION;
    assert.equal(isAdminNotificationProductionEnv(), false);
    assert.equal(resolveAdminNotificationDelivery().mode, "mock");
    assert.equal(resolveWelcomeNotificationDelivery("member@example.com").mode, "mock");
    assert.equal(isRealOrTestDeliveryMode("mock"), false);

    process.env.ADMIN_NOTIFICATION_TEST_EMAIL = "admin-test@example.com";
    process.env.USER_WELCOME_TEST_EMAIL = "welcome-test@example.com";
    const adminTest = resolveAdminNotificationDelivery();
    assert.equal(adminTest.mode, "test");
    assert.equal(adminTest.to, "admin-test@example.com");
    const welcomeTest = resolveWelcomeNotificationDelivery("member@example.com");
    assert.equal(welcomeTest.mode, "test");
    assert.equal(welcomeTest.to, "welcome-test@example.com");
    assert.equal(isRealOrTestDeliveryMode(adminTest.mode), true);

    // Quoted Vercel values must still resolve to test delivery.
    process.env.ADMIN_NOTIFICATION_TEST_EMAIL = '"quoted-admin@example.com"';
    process.env.USER_WELCOME_TEST_EMAIL = "'quoted-welcome@example.com'";
    assert.equal(readEmailEnv("ADMIN_NOTIFICATION_TEST_EMAIL"), "quoted-admin@example.com");
    assert.equal(resolveAdminNotificationDelivery().to, "quoted-admin@example.com");
    assert.equal(resolveWelcomeNotificationDelivery("member@example.com").to, "quoted-welcome@example.com");

    const diag = getRegistrationDeliveryDiagnostics();
    assert.equal(diag.vercelEnv, "preview");
    assert.equal(diag.hasAdminTestEmail, true);
    assert.equal(diag.hasWelcomeTestEmail, true);
    assert.equal(diag.adminMode, "test");
    assert.doesNotMatch(JSON.stringify(diag), /@/);

    process.env.VERCEL_ENV = "production";
    delete process.env.USER_WELCOME_TEST_EMAIL;
    delete process.env.ADMIN_NOTIFICATION_TEST_EMAIL;
    const welcomeProd = resolveWelcomeNotificationDelivery("member@example.com");
    assert.equal(welcomeProd.mode, "production");
    assert.equal(welcomeProd.to, "member@example.com");
    const adminProd = resolveAdminNotificationDelivery();
    assert.equal(adminProd.mode, "production");
    assert.equal(adminProd.to, "prod-admin@example.com");
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("Preview auth origin prefers runtime host over NEXT_PUBLIC_SITE_URL", () => {
  const prev = {
    VERCEL_ENV: process.env.VERCEL_ENV,
    NEXT_PUBLIC_SITE_URL: process.env.NEXT_PUBLIC_SITE_URL,
  };
  try {
    process.env.VERCEL_ENV = "preview";
    process.env.NEXT_PUBLIC_SITE_URL = "https://www.firenepal.com";
    const req = new Request("https://fire-nepal-git-cursor-admin-preview.vercel.app/auth/callback?code=x");
    assert.equal(
      getSiteOriginForServerAuthRedirect(req),
      "https://fire-nepal-git-cursor-admin-preview.vercel.app",
    );
    // Server/node path without window falls back to SITE_URL.
    assert.equal(getAuthRuntimeOrigin(), "https://www.firenepal.com");
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("isMockOutboxDelivery detects mock markers", () => {
  assert.equal(isMockOutboxDelivery({ provider_message: "mock:non_production_env:preview", resend_id: "mock_admin_53799b01" }), true);
  assert.equal(isMockOutboxDelivery({ provider_message: "sent via resend", resend_id: "re_123" }), false);
  assert.equal(isMockOutboxDelivery({ provider_message: "awaiting_email_verification", resend_id: null }), false);
});

test("Preview test_recipient rows reopen only in Production (shared outbox isolation)", () => {
  const prev = {
    VERCEL_ENV: process.env.VERCEL_ENV,
    ADMIN_NOTIFICATION_EMAIL: process.env.ADMIN_NOTIFICATION_EMAIL,
    ADMIN_NOTIFICATION_TEST_EMAIL: process.env.ADMIN_NOTIFICATION_TEST_EMAIL,
    USER_WELCOME_TEST_EMAIL: process.env.USER_WELCOME_TEST_EMAIL,
  };
  const testRow = {
    delivery_status: "sent",
    provider_message: "test_recipient",
    resend_id: "re_preview_test_1",
  };
  const prodRow = {
    delivery_status: "sent",
    provider_message: null,
    resend_id: "re_prod_1",
  };
  try {
    assert.equal(isPreviewTestOutboxDelivery(testRow), true);
    assert.equal(isPreviewTestOutboxDelivery(prodRow), false);

    process.env.VERCEL_ENV = "preview";
    process.env.ADMIN_NOTIFICATION_TEST_EMAIL = "admin-test@example.com";
    process.env.USER_WELCOME_TEST_EMAIL = "welcome-test@example.com";
    assert.equal(
      canReopenOutboxForCurrentDelivery("admin_new_member", "member@example.com", testRow),
      false,
      "Preview must not reopen its own test_recipient sends (no duplicates)",
    );

    process.env.VERCEL_ENV = "production";
    process.env.ADMIN_NOTIFICATION_EMAIL = "prod-admin@example.com";
    assert.equal(
      canReopenOutboxForCurrentDelivery("admin_new_member", "member@example.com", testRow),
      true,
      "Production must reopen Preview test_recipient so admin inbox is not suppressed",
    );
    assert.equal(
      canReopenOutboxForCurrentDelivery("user_welcome", "member@example.com", testRow),
      true,
      "Production must reopen Preview test welcome so member inbox is not suppressed",
    );
    assert.equal(
      canReopenOutboxForCurrentDelivery("admin_new_member", "member@example.com", prodRow),
      false,
      "Production real sends must stay already_sent",
    );
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

function mockOutboxAdmin({
  alreadySentAdmin = false,
  alreadySentWelcome = false,
  fireNepalId = "FN-2026-000099",
  emailConfirmed = false,
} = {}) {
  const inserts = [];
  /** @type {Map<string, any>} */
  const rows = new Map();
  const userId = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee";
  const authState = { emailConfirmed: Boolean(emailConfirmed) };

  if (alreadySentAdmin) {
    rows.set("admin_new_member", {
      id: "row-admin",
      user_id: userId,
      email: "new@example.com",
      delivery_status: "sent",
      attempt_count: 1,
      max_attempts: 5,
      idempotency_key: "admin-new-member:" + userId,
      fire_nepal_id: fireNepalId,
      registration_method: "Email / Password",
      notification_type: "admin_new_member",
      next_retry_at: null,
      subject: null,
      provider_message: null,
      resend_id: "email_admin",
    });
  }
  if (alreadySentWelcome) {
    rows.set("user_welcome", {
      id: "row-welcome",
      user_id: userId,
      email: "new@example.com",
      delivery_status: "sent",
      attempt_count: 1,
      max_attempts: 5,
      idempotency_key: "user-welcome:" + userId,
      fire_nepal_id: fireNepalId,
      registration_method: "Email / Password",
      notification_type: "user_welcome",
      next_retry_at: null,
      subject: null,
      provider_message: null,
      resend_id: "email_welcome",
    });
  }

  function getById(id) {
    for (const row of rows.values()) if (row.id === id) return row;
    return null;
  }

  const admin = {
    from(table) {
      if (table === "user_profiles") {
        return {
          select() {
            const profile = {
              id: userId,
              full_name: "Test User",
              display_name: "Test User",
              fire_nepal_id: fireNepalId,
              created_at: "2026-08-21T06:00:00.000Z",
              membership_plan: "free",
              membership_start: null,
              membership_expiry: null,
              membership_suspended_at: null,
              membership_archived_at: null,
            };
            return {
              data: [profile],
              error: null,
              eq() {
                return { maybeSingle: async () => ({ data: profile, error: null }) };
              },
              then(resolve) {
                resolve({ data: [profile], error: null });
              },
            };
          },
        };
      }

      if (table === "admin_new_user_emails") {
        return {
          select() {
            const filters = {};
            const chain = {
              eq(col, val) {
                filters[col] = val;
                return chain;
              },
              in() {
                return {
                  lte() {
                    return {
                      order() {
                        return {
                          limit: async () => ({
                            data: [...rows.values()].map((r) => ({ id: r.id })),
                            error: null,
                          }),
                        };
                      },
                    };
                  },
                  select() {
                    return {
                      maybeSingle: async () => {
                        const row = filters.id ? getById(filters.id) : null;
                        return { data: row ? { id: row.id } : null, error: null };
                      },
                    };
                  },
                };
              },
              maybeSingle: async () => {
                if (filters.id) {
                  const row = getById(filters.id);
                  return { data: row, error: null };
                }
                if (filters.notification_type) {
                  return { data: rows.get(filters.notification_type) ?? null, error: null };
                }
                // legacy single-row lookup
                return { data: rows.get("admin_new_member") ?? null, error: null };
              },
            };
            return chain;
          },
          insert(payload) {
            inserts.push(payload);
            const type = payload.notification_type || "admin_new_member";
            const id = type === "user_welcome" ? "row-welcome" : "row-admin";
            const row = {
              id,
              ...payload,
              attempt_count: payload.attempt_count ?? 0,
              max_attempts: payload.max_attempts ?? 5,
              notification_type: type,
            };
            rows.set(type, row);
            return {
              select() {
                return { maybeSingle: async () => ({ data: { id }, error: null }) };
              },
            };
          },
          update(patch) {
            const filters = {};
            const apply = () => {
              const target =
                (filters.id && getById(filters.id)) ||
                (filters.notification_type && rows.get(filters.notification_type)) ||
                null;
              if (target) Object.assign(target, patch);
              return target;
            };
            const thenable = {
              eq(col, val) {
                filters[col] = val;
                return thenable;
              },
              in() {
                return {
                  select() {
                    return {
                      maybeSingle: async () => {
                        const target = apply();
                        return { data: target ? { id: target.id } : null, error: null };
                      },
                    };
                  },
                };
              },
              then(resolve) {
                apply();
                resolve({ data: null, error: null });
              },
            };
            return thenable;
          },
        };
      }

      return {
        select: () => ({
          eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
        }),
      };
    },
    auth: {
      admin: {
        getUserById: async () => ({
          data: {
            user: {
              id: userId,
              email: "new@example.com",
              created_at: "2026-08-21T06:00:00.000Z",
              email_confirmed_at: authState.emailConfirmed ? "2026-08-21T06:05:00.000Z" : null,
              identities: [{ provider: "email" }],
              user_metadata: { name: "Test User" },
            },
          },
          error: null,
        }),
      },
    },
  };

  return {
    admin,
    inserts,
    rows,
    userId,
    setEmailConfirmed(next) {
      authState.emailConfirmed = Boolean(next);
    },
  };
}

test("dual enqueue creates admin + welcome rows; unverified welcome stays pending", async () => {
  const {
    __resetAdminNewUserEmailDedupeForTests,
    sendAdminNewUserEmail,
  } = await import("../src/lib/admin-notifications.ts");
  __resetAdminNewUserEmailDedupeForTests();

  const prev = {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    ADMIN_NOTIFICATION_EMAIL: process.env.ADMIN_NOTIFICATION_EMAIL,
    RESEND_FROM_EMAIL: process.env.RESEND_FROM_EMAIL,
    VERCEL_ENV: process.env.VERCEL_ENV,
  };
  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.ADMIN_NOTIFICATION_EMAIL = "admin@example.com";
  process.env.RESEND_FROM_EMAIL = "FIRE Nepal <onboarding@firenepal.com>";
  process.env.VERCEL_ENV = "production";

  let sendCount = 0;
  const keys = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : String(input.url ?? input);
    if (url.includes("api.resend.com/emails")) {
      sendCount += 1;
      const headers = init?.headers ?? {};
      keys.push(headers["Idempotency-Key"] || (headers instanceof Headers ? headers.get("Idempotency-Key") : null));
      return new Response(JSON.stringify({ id: `email_${sendCount}` }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return originalFetch(input, init);
  };

  try {
    const { admin, inserts, rows } = mockOutboxAdmin({ emailConfirmed: false });
    const result = await sendAdminNewUserEmail({
      name: "Test User",
      email: "new@example.com",
      userId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      registeredAtIso: "2026-08-21T06:00:00.000Z",
      admin,
    });

    assert.equal(result.ok, true);
    assert.equal(sendCount, 1, "only admin email should send while unverified");
    assert.equal(inserts.length, 2);
    assert.ok(inserts.some((i) => i.notification_type === "admin_new_member"));
    assert.ok(inserts.some((i) => i.notification_type === "user_welcome"));
    assert.equal(rows.get("user_welcome")?.delivery_status, "pending");
    assert.match(String(rows.get("user_welcome")?.provider_message ?? ""), /awaiting_email_verification/);
    assert.equal(keys[0], "admin-new-member:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee");
    assert.equal(result.welcome?.reason, "awaiting_email_verification");
  } finally {
    globalThis.fetch = originalFetch;
    __resetAdminNewUserEmailDedupeForTests();
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("verified welcome sends independently with its own idempotency key", async () => {
  const {
    __resetAdminNewUserEmailDedupeForTests,
    sendAdminNewUserEmail,
  } = await import("../src/lib/admin-notifications.ts");
  __resetAdminNewUserEmailDedupeForTests();

  const prev = {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    ADMIN_NOTIFICATION_EMAIL: process.env.ADMIN_NOTIFICATION_EMAIL,
    RESEND_FROM_EMAIL: process.env.RESEND_FROM_EMAIL,
    VERCEL_ENV: process.env.VERCEL_ENV,
  };
  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.ADMIN_NOTIFICATION_EMAIL = "admin@example.com";
  process.env.RESEND_FROM_EMAIL = "FIRE Nepal <onboarding@firenepal.com>";
  process.env.VERCEL_ENV = "production";

  let sendCount = 0;
  const keys = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : String(input.url ?? input);
    if (url.includes("api.resend.com/emails")) {
      sendCount += 1;
      const headers = init?.headers ?? {};
      keys.push(headers["Idempotency-Key"] || (headers instanceof Headers ? headers.get("Idempotency-Key") : null));
      return new Response(JSON.stringify({ id: `email_${sendCount}` }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return originalFetch(input, init);
  };

  try {
    const { admin } = mockOutboxAdmin({ alreadySentAdmin: true, emailConfirmed: true });
    const result = await sendAdminNewUserEmail({
      name: "Test User",
      email: "new@example.com",
      userId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      registeredAtIso: "2026-08-21T06:00:00.000Z",
      admin,
    });

    assert.equal(result.ok, true);
    assert.equal(result.skipped, true);
    assert.equal(result.reason, "already_sent");
    assert.equal(result.welcome?.ok, true);
    assert.equal(sendCount, 1, "welcome only");
    assert.equal(keys[0], "user-welcome:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee");
  } finally {
    globalThis.fetch = originalFetch;
    __resetAdminNewUserEmailDedupeForTests();
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("already-sent dual rows generate zero Resend calls on login-like re-notify", async () => {
  const {
    __resetAdminNewUserEmailDedupeForTests,
    sendAdminNewUserEmail,
  } = await import("../src/lib/admin-notifications.ts");
  __resetAdminNewUserEmailDedupeForTests();

  const prevKey = process.env.RESEND_API_KEY;
  const prevAdmin = process.env.ADMIN_NOTIFICATION_EMAIL;
  const prevVercel = process.env.VERCEL_ENV;
  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.ADMIN_NOTIFICATION_EMAIL = "admin@example.com";
  process.env.VERCEL_ENV = "production";

  let sendCount = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : String(input.url ?? input);
    if (url.includes("api.resend.com/emails")) {
      sendCount += 1;
      return new Response(JSON.stringify({ id: "x" }), { status: 200 });
    }
    return originalFetch(input, init);
  };

  try {
    const { admin } = mockOutboxAdmin({ alreadySentAdmin: true, alreadySentWelcome: true, emailConfirmed: true });
    const result = await sendAdminNewUserEmail({
      name: "Test User",
      email: "new@example.com",
      userId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      registeredAtIso: "2026-08-21T06:00:00.000Z",
      admin,
    });
    assert.equal(result.ok, true);
    assert.equal(sendCount, 0);
  } finally {
    globalThis.fetch = originalFetch;
    __resetAdminNewUserEmailDedupeForTests();
    if (prevKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevKey;
    if (prevAdmin === undefined) delete process.env.ADMIN_NOTIFICATION_EMAIL;
    else process.env.ADMIN_NOTIFICATION_EMAIL = prevAdmin;
    if (prevVercel === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = prevVercel;
  }
});

test("admin send failure does not throw and does not block registration path", async () => {
  const {
    __resetAdminNewUserEmailDedupeForTests,
    sendAdminNewUserEmail,
  } = await import("../src/lib/admin-notifications.ts");
  __resetAdminNewUserEmailDedupeForTests();

  const prevKey = process.env.RESEND_API_KEY;
  const prevAdmin = process.env.ADMIN_NOTIFICATION_EMAIL;
  const prevFrom = process.env.RESEND_FROM_EMAIL;
  const prevVercel = process.env.VERCEL_ENV;
  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.ADMIN_NOTIFICATION_EMAIL = "admin@example.com";
  process.env.RESEND_FROM_EMAIL = "FIRE Nepal <onboarding@firenepal.com>";
  process.env.VERCEL_ENV = "production";

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : String(input.url ?? input);
    if (url.includes("api.resend.com/emails")) {
      return new Response(JSON.stringify({ message: "provider down" }), { status: 500 });
    }
    return originalFetch(input, init);
  };

  try {
    const { admin } = mockOutboxAdmin({ emailConfirmed: false });
    const result = await sendAdminNewUserEmail({
      name: "Test User",
      email: "new@example.com",
      userId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      registeredAtIso: "2026-08-21T06:00:00.000Z",
      admin,
    });
    assert.equal(result.ok, false);
    assert.equal(result.reason, "send_failed");
  } finally {
    globalThis.fetch = originalFetch;
    __resetAdminNewUserEmailDedupeForTests();
    if (prevKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevKey;
    if (prevAdmin === undefined) delete process.env.ADMIN_NOTIFICATION_EMAIL;
    else process.env.ADMIN_NOTIFICATION_EMAIL = prevAdmin;
    if (prevFrom === undefined) delete process.env.RESEND_FROM_EMAIL;
    else process.env.RESEND_FROM_EMAIL = prevFrom;
    if (prevVercel === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = prevVercel;
  }
});

test("unverified welcome deferral does not burn attempt_count", async () => {
  const {
    __resetAdminNewUserEmailDedupeForTests,
    sendAdminNewUserEmail,
  } = await import("../src/lib/admin-notifications.ts");
  __resetAdminNewUserEmailDedupeForTests();

  const prev = {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    ADMIN_NOTIFICATION_EMAIL: process.env.ADMIN_NOTIFICATION_EMAIL,
    RESEND_FROM_EMAIL: process.env.RESEND_FROM_EMAIL,
    VERCEL_ENV: process.env.VERCEL_ENV,
  };
  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.ADMIN_NOTIFICATION_EMAIL = "admin@example.com";
  process.env.RESEND_FROM_EMAIL = "FIRE Nepal <onboarding@firenepal.com>";
  process.env.VERCEL_ENV = "production";

  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : String(input.url ?? input);
    if (url.includes("api.resend.com/emails")) {
      return new Response(JSON.stringify({ id: "email_1" }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return originalFetch(input, init);
  };

  try {
    const { admin, rows } = mockOutboxAdmin({ emailConfirmed: false });
    await sendAdminNewUserEmail({
      name: "Test User",
      email: "new@example.com",
      userId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      registeredAtIso: "2026-08-21T06:00:00.000Z",
      admin,
      skipIdWait: true,
    });
    assert.equal(rows.get("user_welcome")?.delivery_status, "pending");
    assert.equal(rows.get("user_welcome")?.attempt_count, 0, "verification wait must not consume attempts");
    assert.match(String(rows.get("user_welcome")?.provider_message ?? ""), /awaiting_email_verification/);
  } finally {
    globalThis.fetch = originalFetch;
    __resetAdminNewUserEmailDedupeForTests();
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("processExistingOnly never inserts rows for historical members", async () => {
  const {
    __resetAdminNewUserEmailDedupeForTests,
    sendAdminNewUserEmail,
  } = await import("../src/lib/admin-notifications.ts");
  __resetAdminNewUserEmailDedupeForTests();

  const prev = {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    ADMIN_NOTIFICATION_EMAIL: process.env.ADMIN_NOTIFICATION_EMAIL,
    VERCEL_ENV: process.env.VERCEL_ENV,
  };
  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.ADMIN_NOTIFICATION_EMAIL = "admin@example.com";
  process.env.VERCEL_ENV = "production";

  let sendCount = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : String(input.url ?? input);
    if (url.includes("api.resend.com/emails")) {
      sendCount += 1;
      return new Response(JSON.stringify({ id: "x" }), { status: 200 });
    }
    return originalFetch(input, init);
  };

  try {
    const { admin, inserts } = mockOutboxAdmin({ emailConfirmed: true });
    const result = await sendAdminNewUserEmail({
      name: "Test User",
      email: "new@example.com",
      userId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      registeredAtIso: "2026-08-21T06:00:00.000Z",
      admin,
      processExistingOnly: true,
      skipIdWait: true,
    });
    assert.equal(inserts.length, 0);
    assert.equal(sendCount, 0);
    assert.equal(result.reason, "no_outbox_row");
  } finally {
    globalThis.fetch = originalFetch;
    __resetAdminNewUserEmailDedupeForTests();
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("immediate dual send reports sub-5s latency once FIRE Nepal ID exists", async () => {
  const {
    __resetAdminNewUserEmailDedupeForTests,
    notifyRegistrationEmails,
  } = await import("../src/lib/admin-notifications.ts");
  __resetAdminNewUserEmailDedupeForTests();

  const prev = {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    ADMIN_NOTIFICATION_EMAIL: process.env.ADMIN_NOTIFICATION_EMAIL,
    RESEND_FROM_EMAIL: process.env.RESEND_FROM_EMAIL,
    VERCEL_ENV: process.env.VERCEL_ENV,
  };
  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.ADMIN_NOTIFICATION_EMAIL = "admin@example.com";
  process.env.RESEND_FROM_EMAIL = "FIRE Nepal <onboarding@firenepal.com>";
  process.env.VERCEL_ENV = "production";

  let sendCount = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : String(input.url ?? input);
    if (url.includes("api.resend.com/emails")) {
      sendCount += 1;
      return new Response(JSON.stringify({ id: `email_${sendCount}` }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return originalFetch(input, init);
  };

  try {
    const { admin } = mockOutboxAdmin({ emailConfirmed: true });
    const started = Date.now();
    const result = await notifyRegistrationEmails({
      admin,
      userId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      email: "new@example.com",
      skipIdWait: false,
    });
    const wallMs = Date.now() - started;
    assert.equal(result.ok, true);
    assert.equal(sendCount, 2, "admin + welcome both dispatch immediately when verified");
    assert.ok(result.timing?.totalMs != null);
    assert.ok(result.timing.totalMs < 5000, `expected <5s, got ${result.timing.totalMs}ms`);
    assert.ok(wallMs < 5000, `wall clock expected <5s, got ${wallMs}ms`);
    assert.ok(result.timing.fireNepalIdObservedAt, "FIRE Nepal ID observation timestamp required");
    assert.equal(result.admin?.ok, true);
    assert.equal(result.welcome?.ok, true);
  } finally {
    globalThis.fetch = originalFetch;
    __resetAdminNewUserEmailDedupeForTests();
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("preview env mocks both notification channels as skipped (not real sent)", async () => {
  const {
    __resetAdminNewUserEmailDedupeForTests,
    sendAdminNewUserEmail,
  } = await import("../src/lib/admin-notifications.ts");
  __resetAdminNewUserEmailDedupeForTests();

  const prevKey = process.env.RESEND_API_KEY;
  const prevAdmin = process.env.ADMIN_NOTIFICATION_EMAIL;
  const prevTest = process.env.ADMIN_NOTIFICATION_TEST_EMAIL;
  const prevWelcomeTest = process.env.USER_WELCOME_TEST_EMAIL;
  const prevVercel = process.env.VERCEL_ENV;
  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.ADMIN_NOTIFICATION_EMAIL = "prod-admin@example.com";
  delete process.env.ADMIN_NOTIFICATION_TEST_EMAIL;
  delete process.env.USER_WELCOME_TEST_EMAIL;
  process.env.VERCEL_ENV = "preview";

  let sendCount = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : String(input.url ?? input);
    if (url.includes("api.resend.com/emails")) {
      sendCount += 1;
      return new Response(JSON.stringify({ id: "nope" }), { status: 200 });
    }
    return originalFetch(input, init);
  };

  try {
    const { admin, rows } = mockOutboxAdmin({ emailConfirmed: true });
    const result = await sendAdminNewUserEmail({
      name: "Test User",
      email: "new@example.com",
      userId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      registeredAtIso: "2026-08-21T06:00:00.000Z",
      admin,
    });
    assert.equal(result.ok, true);
    assert.equal(result.reason, "mocked");
    assert.equal(result.welcome?.reason, "mocked");
    assert.equal(sendCount, 0);
    assert.equal(rows.get("admin_new_member")?.delivery_status, "skipped");
    assert.equal(rows.get("user_welcome")?.delivery_status, "skipped");
    assert.match(String(rows.get("admin_new_member")?.provider_message ?? ""), /^mock:/);
    assert.match(String(rows.get("admin_new_member")?.resend_id ?? ""), /^mock_/);
  } finally {
    globalThis.fetch = originalFetch;
    __resetAdminNewUserEmailDedupeForTests();
    if (prevKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevKey;
    if (prevAdmin === undefined) delete process.env.ADMIN_NOTIFICATION_EMAIL;
    else process.env.ADMIN_NOTIFICATION_EMAIL = prevAdmin;
    if (prevTest === undefined) delete process.env.ADMIN_NOTIFICATION_TEST_EMAIL;
    else process.env.ADMIN_NOTIFICATION_TEST_EMAIL = prevTest;
    if (prevWelcomeTest === undefined) delete process.env.USER_WELCOME_TEST_EMAIL;
    else process.env.USER_WELCOME_TEST_EMAIL = prevWelcomeTest;
    if (prevVercel === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = prevVercel;
  }
});

test("preview with authorized test recipients uses real Resend acceptance", async () => {
  const {
    __resetAdminNewUserEmailDedupeForTests,
    sendAdminNewUserEmail,
  } = await import("../src/lib/admin-notifications.ts");
  __resetAdminNewUserEmailDedupeForTests();

  const prev = {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    ADMIN_NOTIFICATION_EMAIL: process.env.ADMIN_NOTIFICATION_EMAIL,
    ADMIN_NOTIFICATION_TEST_EMAIL: process.env.ADMIN_NOTIFICATION_TEST_EMAIL,
    USER_WELCOME_TEST_EMAIL: process.env.USER_WELCOME_TEST_EMAIL,
    RESEND_FROM_EMAIL: process.env.RESEND_FROM_EMAIL,
    VERCEL_ENV: process.env.VERCEL_ENV,
  };
  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.ADMIN_NOTIFICATION_EMAIL = "prod-admin@example.com";
  process.env.ADMIN_NOTIFICATION_TEST_EMAIL = "admin-test@example.com";
  process.env.USER_WELCOME_TEST_EMAIL = "welcome-test@example.com";
  process.env.RESEND_FROM_EMAIL = "FIRE Nepal <onboarding@firenepal.com>";
  process.env.VERCEL_ENV = "preview";

  let sendCount = 0;
  /** @type {any[]} */
  const payloads = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : String(input.url ?? input);
    if (url.includes("api.resend.com/emails")) {
      sendCount += 1;
      payloads.push(JSON.parse(String(init?.body ?? "{}")));
      return new Response(JSON.stringify({ id: `re_accept_${sendCount}` }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return originalFetch(input, init);
  };

  try {
    const { admin, rows } = mockOutboxAdmin({ emailConfirmed: true });
    const result = await sendAdminNewUserEmail({
      name: "Test User",
      email: "new@example.com",
      userId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      registeredAtIso: "2026-08-21T06:00:00.000Z",
      admin,
      skipIdWait: true,
    });
    assert.equal(result.ok, true);
    assert.equal(sendCount, 2, "admin + welcome both accepted by Resend in preview test mode");
    assert.deepEqual(payloads[0].to, ["admin-test@example.com"]);
    assert.deepEqual(payloads[1].to, ["welcome-test@example.com"]);
    assert.equal(rows.get("admin_new_member")?.delivery_status, "sent");
    assert.equal(rows.get("admin_new_member")?.resend_id, "re_accept_1");
    assert.doesNotMatch(String(rows.get("admin_new_member")?.provider_message ?? ""), /^mock:/);
    assert.equal(rows.get("user_welcome")?.delivery_status, "sent");
    assert.equal(rows.get("user_welcome")?.resend_id, "re_accept_2");
  } finally {
    globalThis.fetch = originalFetch;
    __resetAdminNewUserEmailDedupeForTests();
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("mock-sent admin row reopens for Resend once Preview test inbox is configured", async () => {
  const {
    __resetAdminNewUserEmailDedupeForTests,
    sendAdminNewUserEmail,
  } = await import("../src/lib/admin-notifications.ts");
  __resetAdminNewUserEmailDedupeForTests();

  const prev = {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    ADMIN_NOTIFICATION_EMAIL: process.env.ADMIN_NOTIFICATION_EMAIL,
    ADMIN_NOTIFICATION_TEST_EMAIL: process.env.ADMIN_NOTIFICATION_TEST_EMAIL,
    USER_WELCOME_TEST_EMAIL: process.env.USER_WELCOME_TEST_EMAIL,
    RESEND_FROM_EMAIL: process.env.RESEND_FROM_EMAIL,
    VERCEL_ENV: process.env.VERCEL_ENV,
  };
  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.ADMIN_NOTIFICATION_EMAIL = "prod-admin@example.com";
  process.env.ADMIN_NOTIFICATION_TEST_EMAIL = "admin-test@example.com";
  process.env.USER_WELCOME_TEST_EMAIL = "welcome-test@example.com";
  process.env.RESEND_FROM_EMAIL = "FIRE Nepal <onboarding@firenepal.com>";
  process.env.VERCEL_ENV = "preview";

  let sendCount = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : String(input.url ?? input);
    if (url.includes("api.resend.com/emails")) {
      sendCount += 1;
      return new Response(JSON.stringify({ id: `re_reopen_${sendCount}` }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return originalFetch(input, init);
  };

  try {
    const { admin, rows, userId } = mockOutboxAdmin({ alreadySentAdmin: true, emailConfirmed: true });
    // Simulate the FN-2026-000240 mock marker that previously blocked real delivery.
    Object.assign(rows.get("admin_new_member"), {
      delivery_status: "sent",
      provider_message: "mock:non_production_env:preview",
      resend_id: "mock_admin_53799b01",
    });
    rows.set("user_welcome", {
      id: "row-welcome",
      user_id: userId,
      email: "new@example.com",
      delivery_status: "pending",
      attempt_count: 0,
      max_attempts: 5,
      idempotency_key: "user-welcome:" + userId,
      fire_nepal_id: "FN-2026-000099",
      registration_method: "Email / Password",
      notification_type: "user_welcome",
      next_retry_at: new Date(Date.now() + 6 * 60 * 60 * 1000).toISOString(),
      subject: null,
      provider_message: "awaiting_email_verification",
      resend_id: null,
    });

    const result = await sendAdminNewUserEmail({
      name: "Test User",
      email: "new@example.com",
      userId,
      registeredAtIso: "2026-08-21T06:00:00.000Z",
      admin,
      processExistingOnly: true,
      skipIdWait: true,
    });

    assert.equal(result.ok, true);
    assert.equal(sendCount, 2, "mock reopen + verified welcome both hit Resend");
    assert.equal(rows.get("admin_new_member")?.delivery_status, "sent");
    assert.equal(rows.get("admin_new_member")?.resend_id, "re_reopen_1");
    assert.doesNotMatch(String(rows.get("admin_new_member")?.resend_id ?? ""), /^mock_/);
    assert.equal(rows.get("user_welcome")?.delivery_status, "sent");
    assert.equal(rows.get("user_welcome")?.resend_id, "re_reopen_2");
  } finally {
    globalThis.fetch = originalFetch;
    __resetAdminNewUserEmailDedupeForTests();
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("verified callback release sends pending welcome immediately without waiting retry window", async () => {
  const {
    __resetAdminNewUserEmailDedupeForTests,
    sendAdminNewUserEmail,
  } = await import("../src/lib/admin-notifications.ts");
  __resetAdminNewUserEmailDedupeForTests();

  const prev = {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    ADMIN_NOTIFICATION_EMAIL: process.env.ADMIN_NOTIFICATION_EMAIL,
    RESEND_FROM_EMAIL: process.env.RESEND_FROM_EMAIL,
    VERCEL_ENV: process.env.VERCEL_ENV,
  };
  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.ADMIN_NOTIFICATION_EMAIL = "admin@example.com";
  process.env.RESEND_FROM_EMAIL = "FIRE Nepal <onboarding@firenepal.com>";
  process.env.VERCEL_ENV = "production";

  let sendCount = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : String(input.url ?? input);
    if (url.includes("api.resend.com/emails")) {
      sendCount += 1;
      return new Response(JSON.stringify({ id: `re_verify_${sendCount}` }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return originalFetch(input, init);
  };

  try {
    const { admin, rows, inserts, userId } = mockOutboxAdmin({ alreadySentAdmin: true, emailConfirmed: true });
    rows.set("user_welcome", {
      id: "row-welcome",
      user_id: userId,
      email: "new@example.com",
      delivery_status: "pending",
      attempt_count: 0,
      max_attempts: 5,
      idempotency_key: "user-welcome:" + userId,
      fire_nepal_id: "FN-2026-000240",
      registration_method: "Email / Password",
      notification_type: "user_welcome",
      next_retry_at: "2026-12-07T11:47:57.027Z",
      subject: null,
      provider_message: "awaiting_email_verification",
      resend_id: null,
    });

    const result = await sendAdminNewUserEmail({
      name: "Test User",
      email: "new@example.com",
      userId,
      registeredAtIso: "2026-08-21T06:00:00.000Z",
      admin,
      processExistingOnly: true,
      skipIdWait: true,
    });

    assert.equal(inserts.length, 0, "login/verify release must not invent historical rows");
    assert.equal(result.skipped, true);
    assert.equal(result.reason, "already_sent");
    assert.equal(result.welcome?.ok, true);
    assert.equal(sendCount, 1, "only welcome should send; admin already real-sent");
    assert.equal(rows.get("user_welcome")?.delivery_status, "sent");
    assert.equal(rows.get("user_welcome")?.resend_id, "re_verify_1");
  } finally {
    globalThis.fetch = originalFetch;
    __resetAdminNewUserEmailDedupeForTests();
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("Preview test_recipient shared outbox does not suppress Production recipient delivery", async () => {
  const {
    __resetAdminNewUserEmailDedupeForTests,
    sendAdminNewUserEmail,
  } = await import("../src/lib/admin-notifications.ts");
  __resetAdminNewUserEmailDedupeForTests();

  const prev = {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    ADMIN_NOTIFICATION_EMAIL: process.env.ADMIN_NOTIFICATION_EMAIL,
    ADMIN_NOTIFICATION_TEST_EMAIL: process.env.ADMIN_NOTIFICATION_TEST_EMAIL,
    USER_WELCOME_TEST_EMAIL: process.env.USER_WELCOME_TEST_EMAIL,
    RESEND_FROM_EMAIL: process.env.RESEND_FROM_EMAIL,
    VERCEL_ENV: process.env.VERCEL_ENV,
  };
  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.ADMIN_NOTIFICATION_EMAIL = "prod-admin@example.com";
  delete process.env.ADMIN_NOTIFICATION_TEST_EMAIL;
  delete process.env.USER_WELCOME_TEST_EMAIL;
  process.env.RESEND_FROM_EMAIL = "FIRE Nepal <onboarding@firenepal.com>";
  process.env.VERCEL_ENV = "production";

  let sendCount = 0;
  /** @type {any[]} */
  const payloads = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : String(input.url ?? input);
    if (url.includes("api.resend.com/emails")) {
      sendCount += 1;
      payloads.push(JSON.parse(String(init?.body ?? "{}")));
      return new Response(JSON.stringify({ id: `re_prod_${sendCount}` }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return originalFetch(input, init);
  };

  try {
    const { admin, rows, userId } = mockOutboxAdmin({ emailConfirmed: true });
    rows.set("admin_new_member", {
      id: "row-admin",
      user_id: userId,
      email: "new@example.com",
      delivery_status: "sent",
      attempt_count: 1,
      max_attempts: 5,
      idempotency_key: "admin-new-member:" + userId,
      fire_nepal_id: "FN-2026-000099",
      registration_method: "Email / Password",
      notification_type: "admin_new_member",
      next_retry_at: null,
      subject: "Admin subject",
      provider_message: "test_recipient",
      resend_id: "re_preview_admin",
    });
    rows.set("user_welcome", {
      id: "row-welcome",
      user_id: userId,
      email: "new@example.com",
      delivery_status: "sent",
      attempt_count: 1,
      max_attempts: 5,
      idempotency_key: "user-welcome:" + userId,
      fire_nepal_id: "FN-2026-000099",
      registration_method: "Email / Password",
      notification_type: "user_welcome",
      next_retry_at: null,
      subject: "Welcome subject",
      provider_message: "test_recipient",
      resend_id: "re_preview_welcome",
    });

    const result = await sendAdminNewUserEmail({
      name: "Test User",
      email: "new@example.com",
      userId,
      registeredAtIso: "2026-08-21T06:00:00.000Z",
      admin,
      processExistingOnly: true,
      skipIdWait: true,
    });

    assert.equal(result.ok, true);
    assert.equal(sendCount, 2, "Production must re-deliver both channels after Preview test_recipient");
    assert.deepEqual(payloads[0].to, ["prod-admin@example.com"]);
    assert.deepEqual(payloads[1].to, ["new@example.com"]);
    assert.equal(rows.get("admin_new_member")?.resend_id, "re_prod_1");
    assert.equal(rows.get("user_welcome")?.resend_id, "re_prod_2");
    assert.notEqual(rows.get("admin_new_member")?.provider_message, "test_recipient");
  } finally {
    globalThis.fetch = originalFetch;
    __resetAdminNewUserEmailDedupeForTests();
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("live sequence: signup admin sent + welcome deferred → verify → welcome immediate (<5s), no duplicate", async () => {
  const {
    __resetAdminNewUserEmailDedupeForTests,
    sendAdminNewUserEmail,
  } = await import("../src/lib/admin-notifications.ts");
  const { OUTBOX_NOT_DELIVERED_SENT_AT: epochSentAt } = await import(
    "../src/lib/admin-new-user-email/outbox.ts"
  );
  __resetAdminNewUserEmailDedupeForTests();

  const prev = {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    ADMIN_NOTIFICATION_EMAIL: process.env.ADMIN_NOTIFICATION_EMAIL,
    ADMIN_NOTIFICATION_TEST_EMAIL: process.env.ADMIN_NOTIFICATION_TEST_EMAIL,
    USER_WELCOME_TEST_EMAIL: process.env.USER_WELCOME_TEST_EMAIL,
    RESEND_FROM_EMAIL: process.env.RESEND_FROM_EMAIL,
    VERCEL_ENV: process.env.VERCEL_ENV,
  };
  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.ADMIN_NOTIFICATION_EMAIL = "prod-admin@example.com";
  process.env.ADMIN_NOTIFICATION_TEST_EMAIL = "admin-test@example.com";
  process.env.USER_WELCOME_TEST_EMAIL = "welcome-test@example.com";
  process.env.RESEND_FROM_EMAIL = "FIRE Nepal <onboarding@firenepal.com>";
  process.env.VERCEL_ENV = "preview";

  let sendCount = 0;
  /** @type {any[]} */
  const payloads = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : String(input.url ?? input);
    if (url.includes("api.resend.com/emails")) {
      sendCount += 1;
      payloads.push(JSON.parse(String(init?.body ?? "{}")));
      return new Response(JSON.stringify({ id: `re_live_${sendCount}` }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return originalFetch(input, init);
  };

  try {
    const { admin, rows, inserts, userId, setEmailConfirmed } = mockOutboxAdmin({
      emailConfirmed: false,
      fireNepalId: "FN-2026-000241",
    });

    // 1) Signup (unverified): admin sends, welcome defers.
    const signup = await sendAdminNewUserEmail({
      name: "Live User",
      email: "officialfirenepal@gmail.com",
      userId,
      registeredAtIso: "2026-12-07T09:52:54.000Z",
      admin,
      skipIdWait: true,
    });
    assert.equal(signup.ok, true);
    assert.equal(sendCount, 1, "only admin should send while unverified");
    assert.equal(rows.get("admin_new_member")?.delivery_status, "sent");
    assert.equal(rows.get("admin_new_member")?.provider_message, "test_recipient");
    assert.equal(rows.get("user_welcome")?.delivery_status, "pending");
    assert.match(String(rows.get("user_welcome")?.provider_message ?? ""), /awaiting_email_verification/);
    assert.equal(rows.get("user_welcome")?.attempt_count, 0);
    assert.equal(rows.get("user_welcome")?.resend_id, null);
    assert.equal(rows.get("user_welcome")?.sent_at, epochSentAt);
    assert.ok(rows.get("user_welcome")?.next_retry_at, "deferred welcome schedules cron fallback");

    // 2) Email verified → processExistingOnly must release immediately (ignore next_retry_at).
    setEmailConfirmed(true);
    __resetAdminNewUserEmailDedupeForTests();
    const started = Date.now();
    const verified = await sendAdminNewUserEmail({
      name: "Live User",
      email: "officialfirenepal@gmail.com",
      userId,
      registeredAtIso: "2026-12-07T09:52:54.000Z",
      admin,
      processExistingOnly: true,
      skipIdWait: true,
    });
    const elapsed = Date.now() - started;
    assert.equal(verified.welcome?.ok, true);
    assert.equal(sendCount, 2, "welcome must send immediately after verification");
    assert.deepEqual(payloads[1].to, ["welcome-test@example.com"]);
    assert.equal(rows.get("user_welcome")?.delivery_status, "sent");
    assert.equal(rows.get("user_welcome")?.provider_message, "test_recipient");
    assert.equal(rows.get("user_welcome")?.resend_id, "re_live_2");
    assert.notEqual(rows.get("user_welcome")?.sent_at, epochSentAt);
    assert.ok(elapsed < 5000, `welcome release expected <5s, got ${elapsed}ms`);
    assert.equal(inserts.filter((i) => i.notification_type === "user_welcome").length, 1, "no second welcome row");

    // 3) Repeated verify/login must not duplicate.
    __resetAdminNewUserEmailDedupeForTests();
    const again = await sendAdminNewUserEmail({
      name: "Live User",
      email: "officialfirenepal@gmail.com",
      userId,
      registeredAtIso: "2026-12-07T09:52:54.000Z",
      admin,
      processExistingOnly: true,
      skipIdWait: true,
    });
    assert.equal(again.reason, "already_sent");
    assert.equal(sendCount, 2, "no duplicate Resend after already-sent welcome");
  } finally {
    globalThis.fetch = originalFetch;
    __resetAdminNewUserEmailDedupeForTests();
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

test("Preview test_recipient stays already_sent on repeated Preview login/verify", async () => {
  const {
    __resetAdminNewUserEmailDedupeForTests,
    sendAdminNewUserEmail,
  } = await import("../src/lib/admin-notifications.ts");
  __resetAdminNewUserEmailDedupeForTests();

  const prev = {
    RESEND_API_KEY: process.env.RESEND_API_KEY,
    ADMIN_NOTIFICATION_EMAIL: process.env.ADMIN_NOTIFICATION_EMAIL,
    ADMIN_NOTIFICATION_TEST_EMAIL: process.env.ADMIN_NOTIFICATION_TEST_EMAIL,
    USER_WELCOME_TEST_EMAIL: process.env.USER_WELCOME_TEST_EMAIL,
    RESEND_FROM_EMAIL: process.env.RESEND_FROM_EMAIL,
    VERCEL_ENV: process.env.VERCEL_ENV,
  };
  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.ADMIN_NOTIFICATION_EMAIL = "prod-admin@example.com";
  process.env.ADMIN_NOTIFICATION_TEST_EMAIL = "admin-test@example.com";
  process.env.USER_WELCOME_TEST_EMAIL = "welcome-test@example.com";
  process.env.RESEND_FROM_EMAIL = "FIRE Nepal <onboarding@firenepal.com>";
  process.env.VERCEL_ENV = "preview";

  let sendCount = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : String(input.url ?? input);
    if (url.includes("api.resend.com/emails")) {
      sendCount += 1;
      return new Response(JSON.stringify({ id: `re_dup_${sendCount}` }), { status: 200 });
    }
    return originalFetch(input, init);
  };

  try {
    const { admin, rows, inserts, userId } = mockOutboxAdmin({ emailConfirmed: true });
    rows.set("admin_new_member", {
      id: "row-admin",
      user_id: userId,
      email: "new@example.com",
      delivery_status: "sent",
      attempt_count: 1,
      max_attempts: 5,
      idempotency_key: "admin-new-member:" + userId,
      fire_nepal_id: "FN-2026-000099",
      registration_method: "Email / Password",
      notification_type: "admin_new_member",
      next_retry_at: null,
      subject: "Admin subject",
      provider_message: "test_recipient",
      resend_id: "re_preview_admin",
    });
    rows.set("user_welcome", {
      id: "row-welcome",
      user_id: userId,
      email: "new@example.com",
      delivery_status: "sent",
      attempt_count: 1,
      max_attempts: 5,
      idempotency_key: "user-welcome:" + userId,
      fire_nepal_id: "FN-2026-000099",
      registration_method: "Email / Password",
      notification_type: "user_welcome",
      next_retry_at: null,
      subject: "Welcome subject",
      provider_message: "test_recipient",
      resend_id: "re_preview_welcome",
    });

    const first = await sendAdminNewUserEmail({
      name: "Test User",
      email: "new@example.com",
      userId,
      registeredAtIso: "2026-08-21T06:00:00.000Z",
      admin,
      processExistingOnly: true,
      skipIdWait: true,
    });
    const second = await sendAdminNewUserEmail({
      name: "Test User",
      email: "new@example.com",
      userId,
      registeredAtIso: "2026-08-21T06:00:00.000Z",
      admin,
      processExistingOnly: true,
      skipIdWait: true,
    });

    assert.equal(inserts.length, 0);
    assert.equal(first.reason, "already_sent");
    assert.equal(second.reason, "already_sent");
    assert.equal(sendCount, 0, "repeated Preview verify/login must not re-send test emails");
    assert.equal(rows.get("admin_new_member")?.resend_id, "re_preview_admin");
    assert.equal(rows.get("user_welcome")?.resend_id, "re_preview_welcome");
  } finally {
    globalThis.fetch = originalFetch;
    __resetAdminNewUserEmailDedupeForTests();
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});
