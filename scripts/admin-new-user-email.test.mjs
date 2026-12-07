#!/usr/bin/env node
/**
 * Unit tests for admin new-user registration notification email.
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
  isAdminNotificationProductionEnv,
  resolveAdminNotificationDelivery,
} from "../src/lib/admin-new-user-email/env.ts";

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
  assert.equal(adminPanelUrl("https://www.firenepal.com/"), "https://www.firenepal.com/admin");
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

test("subject includes full name and FIRE Nepal ID", () => {
  assert.equal(
    buildAdminNewUserEmailSubject("Ram Bahadur", "FN-2026-000042"),
    "🎉 New Member Joined FIRE Nepal | Ram Bahadur | FN-2026-000042",
  );
  assert.match(buildAdminNewUserEmailSubject("Ram", "FN-2026-000001", true), /^\[TEST\] /);
  assert.match(ADMIN_NEW_USER_EMAIL_SUBJECT, /New Member Joined FIRE Nepal/);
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
  assert.match(built.html, /Ram Bahadur/);
  assert.match(built.html, /FN-2026-000042/);
  assert.match(built.html, /ram@example\.com/);
  assert.match(built.html, />Free</);
  assert.match(built.html, /Pending verification/);
  assert.match(built.html, /Email \/ Password/);
  assert.match(built.html, /Community Growth Overview/);
  assert.match(built.html, />120</);
  assert.match(built.html, />2</);
  assert.match(built.html, />15</);
  assert.match(built.html, />100</);
  assert.match(built.html, />5</);
  assert.match(built.html, /View Member Details/);
  assert.match(built.html, /Open Admin Dashboard/);
  assert.match(built.html, /admin\/members\/11111111-2222-4333-8444-555555555555/);
  assert.match(built.html, /https:\/\/www\.firenepal\.com\/admin/);
  assert.match(built.html, /email-logo\.png/);
  assert.doesNotMatch(built.html, /password\s*[:=]/i);
  assert.doesNotMatch(built.html, /RESEND_API_KEY/i);
  assert.doesNotMatch(built.html, /\botp\b/i);
  assert.match(built.html, /Email \/ Password/);

  assert.match(built.text, /FIRE Nepal ID: FN-2026-000042/);
  assert.match(built.text, /Membership plan: Free/);
  assert.match(built.text, /Total registered members: 120/);
  assert.match(built.text, /Total Elite members: 5/);
  assert.match(built.text, /View Member Details:/);
  assert.match(built.text, /Open Admin Dashboard:/);

  const formattedDate = formatRegistrationDate(registeredAt);
  const formattedTime = formatRegistrationTimeWithTz(registeredAt);
  assert.match(built.html, new RegExp(formattedDate.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(built.html, new RegExp(formattedTime.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  assert.match(formattedTime, /Asia\/Kathmandu/);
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
  assert.match(built.html, /&quot;&gt;&lt;img/);
});

test("preview and local environments never use production ADMIN_NOTIFICATION_EMAIL", () => {
  const prev = {
    VERCEL_ENV: process.env.VERCEL_ENV,
    ADMIN_NOTIFICATION_EMAIL: process.env.ADMIN_NOTIFICATION_EMAIL,
    ADMIN_NOTIFICATION_TEST_EMAIL: process.env.ADMIN_NOTIFICATION_TEST_EMAIL,
    ADMIN_NOTIFICATION_FORCE_PRODUCTION: process.env.ADMIN_NOTIFICATION_FORCE_PRODUCTION,
    NODE_ENV: process.env.NODE_ENV,
  };

  try {
    process.env.VERCEL_ENV = "preview";
    process.env.ADMIN_NOTIFICATION_EMAIL = "prod-admin@example.com";
    delete process.env.ADMIN_NOTIFICATION_TEST_EMAIL;
    delete process.env.ADMIN_NOTIFICATION_FORCE_PRODUCTION;
    assert.equal(isAdminNotificationProductionEnv(), false);
    const preview = resolveAdminNotificationDelivery();
    assert.equal(preview.mode, "mock");

    process.env.ADMIN_NOTIFICATION_TEST_EMAIL = "test-admin@example.com";
    const testMode = resolveAdminNotificationDelivery();
    assert.equal(testMode.mode, "test");
    assert.equal(testMode.to, "test-admin@example.com");

    process.env.VERCEL_ENV = "production";
    delete process.env.ADMIN_NOTIFICATION_TEST_EMAIL;
    const prod = resolveAdminNotificationDelivery();
    assert.equal(prod.mode, "production");
    assert.equal(prod.to, "prod-admin@example.com");
  } finally {
    for (const [k, v] of Object.entries(prev)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
  }
});

function mockOutboxAdmin({ alreadySent = false, fireNepalId = "FN-2026-000099" } = {}) {
  const inserts = [];
  const updates = [];
  let row = alreadySent
    ? {
        id: "row-1",
        user_id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
        email: "new@example.com",
        delivery_status: "sent",
        attempt_count: 1,
        max_attempts: 5,
        idempotency_key: "admin-new-user:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
        fire_nepal_id: fireNepalId,
        registration_method: "Email / Password",
        next_retry_at: null,
        subject: null,
        provider_message: null,
        resend_id: "email_1",
      }
    : null;

  const from = (table) => {
    if (table === "admin_new_user_emails") {
      return {
        select() {
          return {
            eq() {
              return {
                maybeSingle: async () => ({ data: row, error: null }),
                in() {
                  return {
                    select() {
                      return {
                        maybeSingle: async () => ({ data: row ? { id: row.id } : null, error: null }),
                      };
                    },
                  };
                },
              };
            },
            in() {
              return {
                lte() {
                  return {
                    order() {
                      return {
                        limit: async () => ({ data: row ? [{ id: row.id }] : [], error: null }),
                      };
                    },
                  };
                },
              };
            },
          };
        },
        insert(payload) {
          inserts.push(payload);
          row = {
            id: "row-1",
            ...payload,
            attempt_count: payload.attempt_count ?? 0,
            max_attempts: payload.max_attempts ?? 5,
          };
          return {
            select() {
              return {
                maybeSingle: async () => ({ data: { id: "row-1" }, error: null }),
              };
            },
          };
        },
        update(patch) {
          updates.push(patch);
          if (row) row = { ...row, ...patch };
          const chain = {
            eq() {
              return chain;
            },
            in() {
              return chain;
            },
            select() {
              return {
                maybeSingle: async () => ({ data: row ? { id: row.id } : null, error: null }),
              };
            },
            then: undefined,
          };
          // Support await-less update(...).eq().eq() used by claim + markOutbox
          chain.eq = () => chain;
          chain.in = () => ({
            select() {
              return {
                maybeSingle: async () => ({ data: row ? { id: row.id } : null, error: null }),
              };
            },
            eq() {
              return this;
            },
          });
          // markOutbox awaits update().eq() — make thenable
          const thenable = {
            eq() {
              return thenable;
            },
            in() {
              return {
                select() {
                  return {
                    maybeSingle: async () => ({ data: row ? { id: row.id } : null, error: null }),
                  };
                },
              };
            },
            then(resolve) {
              resolve({ data: null, error: null });
            },
          };
          return thenable;
        },
      };
    }

    if (table === "user_profiles") {
      return {
        select() {
          return {
            eq() {
              return {
                maybeSingle: async () => ({
                  data: {
                    id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
                    full_name: "Test User",
                    display_name: "Test User",
                    fire_nepal_id: fireNepalId,
                    created_at: "2026-08-21T06:00:00.000Z",
                    membership_plan: "free",
                    membership_start: null,
                    membership_expiry: null,
                    membership_suspended_at: null,
                    membership_archived_at: null,
                  },
                  error: null,
                }),
              };
            },
            // community stats path: select without eq
            then: undefined,
          };
        },
      };
    }

    return {
      select: () => ({
        eq: () => ({ maybeSingle: async () => ({ data: null, error: null }) }),
      }),
    };
  };

  // Community stats calls .from("user_profiles").select(...) without .eq — need awaitable select result.
  const admin = {
    from(table) {
      if (table === "user_profiles") {
        return {
          select(cols) {
            const rows = [
              {
                id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
                full_name: "Test User",
                display_name: "Test User",
                fire_nepal_id: fireNepalId,
                created_at: "2026-08-21T06:00:00.000Z",
                membership_plan: "free",
                membership_start: null,
                membership_expiry: null,
                membership_suspended_at: null,
                membership_archived_at: null,
              },
            ];
            const result = {
              data: rows,
              error: null,
              eq(_col, _val) {
                return {
                  maybeSingle: async () => ({ data: rows[0], error: null }),
                };
              },
              then(resolve) {
                resolve({ data: rows, error: null });
              },
            };
            return result;
          },
        };
      }
      return from(table);
    },
    auth: {
      admin: {
        getUserById: async () => ({
          data: {
            user: {
              id: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
              email: "new@example.com",
              created_at: "2026-08-21T06:00:00.000Z",
              email_confirmed_at: null,
              identities: [{ provider: "email" }],
              user_metadata: { name: "Test User" },
            },
          },
          error: null,
        }),
      },
    },
  };

  return { admin, inserts, updates, getRow: () => row };
}

test("sendAdminNewUserEmail is idempotent for the same userId (outbox already sent)", async () => {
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
    const { admin } = mockOutboxAdmin({ alreadySent: true });
    const params = {
      name: "Test User",
      email: "new@example.com",
      userId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      registeredAtIso: "2026-08-21T06:00:00.000Z",
      admin,
    };

    const first = await sendAdminNewUserEmail(params);
    const second = await sendAdminNewUserEmail(params);

    assert.equal(first.ok, true);
    assert.equal(first.skipped, true);
    assert.equal(first.reason, "already_sent");
    assert.equal(second.ok, true);
    assert.equal(second.skipped, true);
    assert.equal(sendCount, 0, "already-sent outbox must not call Resend");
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

test("sendAdminNewUserEmail enqueues and sends once with Resend idempotency key", async () => {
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

  let sendCount = 0;
  let lastIdempotency = null;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : String(input.url ?? input);
    if (url.includes("api.resend.com/emails")) {
      sendCount += 1;
      const headers = init?.headers ?? {};
      lastIdempotency =
        headers["Idempotency-Key"] ||
        headers["idempotency-key"] ||
        (headers instanceof Headers ? headers.get("Idempotency-Key") : null);
      return new Response(JSON.stringify({ id: `email_${sendCount}` }), {
        status: 200,
        headers: { "Content-Type": "application/json" },
      });
    }
    return originalFetch(input, init);
  };

  try {
    const { admin, inserts } = mockOutboxAdmin({ alreadySent: false });
    const result = await sendAdminNewUserEmail({
      name: "Test User",
      email: "new@example.com",
      userId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      registeredAtIso: "2026-08-21T06:00:00.000Z",
      admin,
    });

    assert.equal(result.ok, true);
    assert.equal(sendCount, 1);
    assert.equal(lastIdempotency, "admin-new-user:aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee");
    assert.equal(inserts.length, 1);
    assert.equal(inserts[0].delivery_status, "pending");
    assert.equal(inserts[0].fire_nepal_id, "FN-2026-000099");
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

test("sendAdminNewUserEmail skips production send when ADMIN_NOTIFICATION_EMAIL is unset", async () => {
  const {
    __resetAdminNewUserEmailDedupeForTests,
    sendAdminNewUserEmail,
  } = await import("../src/lib/admin-notifications.ts");

  __resetAdminNewUserEmailDedupeForTests();

  const prevKey = process.env.RESEND_API_KEY;
  const prevAdmin = process.env.ADMIN_NOTIFICATION_EMAIL;
  const prevVercel = process.env.VERCEL_ENV;
  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.VERCEL_ENV = "production";
  delete process.env.ADMIN_NOTIFICATION_EMAIL;

  let sendCount = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : String(input.url ?? input);
    if (url.includes("api.resend.com/emails")) {
      sendCount += 1;
      return new Response(JSON.stringify({ id: "should-not-send" }), { status: 200 });
    }
    return originalFetch(input, init);
  };

  try {
    const { admin } = mockOutboxAdmin();
    const result = await sendAdminNewUserEmail({
      name: "Test User",
      email: "new@example.com",
      userId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      registeredAtIso: "2026-08-21T06:00:00.000Z",
      admin,
    });
    assert.equal(result.ok, true);
    assert.equal(result.skipped, true);
    assert.equal(result.reason, "recipient_not_configured");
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

test("sendAdminNewUserEmail failure does not throw (registration must stay ok)", async () => {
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
    const { admin } = mockOutboxAdmin();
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

test("preview env mocks delivery and does not call Resend with production admin inbox", async () => {
  const {
    __resetAdminNewUserEmailDedupeForTests,
    sendAdminNewUserEmail,
  } = await import("../src/lib/admin-notifications.ts");

  __resetAdminNewUserEmailDedupeForTests();

  const prevKey = process.env.RESEND_API_KEY;
  const prevAdmin = process.env.ADMIN_NOTIFICATION_EMAIL;
  const prevTest = process.env.ADMIN_NOTIFICATION_TEST_EMAIL;
  const prevVercel = process.env.VERCEL_ENV;
  process.env.RESEND_API_KEY = "test-resend-key";
  process.env.ADMIN_NOTIFICATION_EMAIL = "prod-admin@example.com";
  delete process.env.ADMIN_NOTIFICATION_TEST_EMAIL;
  process.env.VERCEL_ENV = "preview";

  let sendCount = 0;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const url = typeof input === "string" ? input : input instanceof URL ? input.href : String(input.url ?? input);
    if (url.includes("api.resend.com/emails")) {
      sendCount += 1;
      return new Response(JSON.stringify({ id: "should-not-send" }), { status: 200 });
    }
    return originalFetch(input, init);
  };

  try {
    const { admin } = mockOutboxAdmin();
    const result = await sendAdminNewUserEmail({
      name: "Test User",
      email: "new@example.com",
      userId: "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee",
      registeredAtIso: "2026-08-21T06:00:00.000Z",
      admin,
    });
    assert.equal(result.ok, true);
    assert.equal(result.skipped, true);
    assert.equal(result.reason, "mocked");
    assert.equal(sendCount, 0);
  } finally {
    globalThis.fetch = originalFetch;
    __resetAdminNewUserEmailDedupeForTests();
    if (prevKey === undefined) delete process.env.RESEND_API_KEY;
    else process.env.RESEND_API_KEY = prevKey;
    if (prevAdmin === undefined) delete process.env.ADMIN_NOTIFICATION_EMAIL;
    else process.env.ADMIN_NOTIFICATION_EMAIL = prevAdmin;
    if (prevTest === undefined) delete process.env.ADMIN_NOTIFICATION_TEST_EMAIL;
    else process.env.ADMIN_NOTIFICATION_TEST_EMAIL = prevTest;
    if (prevVercel === undefined) delete process.env.VERCEL_ENV;
    else process.env.VERCEL_ENV = prevVercel;
  }
});
