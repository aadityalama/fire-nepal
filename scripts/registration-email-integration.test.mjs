#!/usr/bin/env node
/**
 * Integration-style automated verification for PR #125 registration emails.
 * Covers signup → OTP/verify release, duplicates, Prod/Preview routing/isolation,
 * and fail-open registration when Resend fails.
 *
 * Run: npx tsx --test scripts/registration-email-integration.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  resolveAdminNotificationDelivery,
  resolveWelcomeNotificationDelivery,
} from "../src/lib/admin-new-user-email/env.ts";
import { notifyRegistrationEmailsClient } from "../src/lib/admin-new-user-email/client-notify.ts";
import { OUTBOX_NOT_DELIVERED_SENT_AT } from "../src/lib/admin-new-user-email/outbox.ts";

function mockOutboxAdmin({ fireNepalId = "FN-2026-009999", emailConfirmed = false } = {}) {
  const inserts = [];
  /** @type {Map<string, any>} */
  const rows = new Map();
  const userId = "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff";
  const authState = { emailConfirmed: Boolean(emailConfirmed) };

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
              full_name: "Integration User",
              display_name: "Integration User",
              fire_nepal_id: fireNepalId,
              created_at: "2026-12-07T09:52:54.000Z",
              membership_plan: "free",
              membership_start: null,
              membership_expiry: null,
              membership_suspended_at: null,
              membership_archived_at: null,
            };
            return {
              eq() {
                return { maybeSingle: async () => ({ data: profile, error: null }) };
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
                if (filters.id) return { data: getById(filters.id), error: null };
                if (filters.notification_type) {
                  return { data: rows.get(filters.notification_type) ?? null, error: null };
                }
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
              email: "member@example.com",
              created_at: "2026-12-07T09:52:54.000Z",
              email_confirmed_at: authState.emailConfirmed ? "2026-12-07T09:53:11.000Z" : null,
              identities: [{ provider: "email" }],
              user_metadata: { name: "Integration User" },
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

function withEnv(map, fn) {
  const prev = {};
  for (const key of Object.keys(map)) {
    prev[key] = process.env[key];
    const val = map[key];
    if (val === undefined) delete process.env[key];
    else process.env[key] = val;
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const [key, val] of Object.entries(prev)) {
        if (val === undefined) delete process.env[key];
        else process.env[key] = val;
      }
    });
}

test("client notify: signup + email_verified use awaited same-origin API (OTP flow contract)", async () => {
  /** @type {any[]} */
  const calls = [];
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    calls.push({
      url: String(input),
      method: init?.method,
      body: JSON.parse(String(init?.body ?? "{}")),
      keepalive: Boolean(init?.keepalive),
      credentials: init?.credentials,
    });
    return new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  };

  try {
    const signup = await notifyRegistrationEmailsClient({
      userId: "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff",
      reason: "signup",
    });
    const verified = await notifyRegistrationEmailsClient({
      userId: "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff",
      reason: "email_verified",
    });
    assert.equal(signup.ok, true);
    assert.equal(verified.ok, true);
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, "/api/admin-notifications/new-user");
    assert.equal(calls[0].body.reason, "signup");
    assert.equal(calls[1].body.reason, "email_verified");
    assert.equal(calls[0].keepalive, true);
    assert.equal(calls[0].credentials, "include");
    assert.equal(calls[1].keepalive, true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("client notify: delivery API failure does not throw (registration fail-open)", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(JSON.stringify({ error: "resend_down" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  try {
    const result = await notifyRegistrationEmailsClient({
      userId: "bbbbbbbb-cccc-4ddd-8eee-ffffffffffff",
      reason: "email_verified",
    });
    assert.equal(result.ok, false);
    assert.equal(result.status, 500);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("integration: automatic signup → OTP verify → immediate welcome; duplicates blocked", async () => {
  await withEnv(
    {
      RESEND_API_KEY: "test-resend-key",
      ADMIN_NOTIFICATION_EMAIL: "prod-admin@example.com",
      ADMIN_NOTIFICATION_TEST_EMAIL: "admin-test@example.com",
      USER_WELCOME_TEST_EMAIL: "welcome-test@example.com",
      RESEND_FROM_EMAIL: "FIRE Nepal <onboarding@firenepal.com>",
      VERCEL_ENV: "preview",
    },
    async () => {
      const {
        __resetAdminNewUserEmailDedupeForTests,
        sendAdminNewUserEmail,
      } = await import("../src/lib/admin-notifications.ts");
      __resetAdminNewUserEmailDedupeForTests();

      let sendCount = 0;
      /** @type {any[]} */
      const payloads = [];
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async (input, init) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : String(input.url ?? input);
        if (url.includes("api.resend.com/emails")) {
          sendCount += 1;
          payloads.push(JSON.parse(String(init?.body ?? "{}")));
          return new Response(JSON.stringify({ id: `re_int_${sendCount}` }), {
            status: 200,
            headers: { "Content-Type": "application/json" },
          });
        }
        return originalFetch(input, init);
      };

      try {
        const { admin, rows, userId, setEmailConfirmed } = mockOutboxAdmin({ emailConfirmed: false });

        // Automatic signup notify (unverified)
        const signup = await sendAdminNewUserEmail({
          name: "Integration User",
          email: "member@example.com",
          userId,
          registeredAtIso: "2026-12-07T09:52:54.000Z",
          admin,
          skipIdWait: true,
        });
        assert.equal(signup.ok, true);
        assert.equal(sendCount, 1);
        assert.deepEqual(payloads[0].to, ["admin-test@example.com"]);
        assert.equal(rows.get("admin_new_member")?.delivery_status, "sent");
        assert.equal(rows.get("user_welcome")?.delivery_status, "pending");
        assert.match(String(rows.get("user_welcome")?.provider_message ?? ""), /awaiting_email_verification/);
        assert.equal(rows.get("user_welcome")?.sent_at, OUTBOX_NOT_DELIVERED_SENT_AT);

        // OTP / email_verified release
        setEmailConfirmed(true);
        __resetAdminNewUserEmailDedupeForTests();
        const started = Date.now();
        const verified = await sendAdminNewUserEmail({
          name: "Integration User",
          email: "member@example.com",
          userId,
          registeredAtIso: "2026-12-07T09:52:54.000Z",
          admin,
          processExistingOnly: true,
          skipIdWait: true,
        });
        const elapsed = Date.now() - started;
        assert.equal(verified.welcome?.ok, true);
        assert.equal(sendCount, 2);
        assert.deepEqual(payloads[1].to, ["welcome-test@example.com"]);
        assert.equal(rows.get("user_welcome")?.delivery_status, "sent");
        assert.equal(rows.get("user_welcome")?.resend_id, "re_int_2");
        assert.ok(elapsed < 5000, `welcome release expected <5s, got ${elapsed}ms`);

        // Duplicate prevention on repeated verify/login
        __resetAdminNewUserEmailDedupeForTests();
        const again = await sendAdminNewUserEmail({
          name: "Integration User",
          email: "member@example.com",
          userId,
          registeredAtIso: "2026-12-07T09:52:54.000Z",
          admin,
          processExistingOnly: true,
          skipIdWait: true,
        });
        assert.equal(again.reason, "already_sent");
        assert.equal(sendCount, 2);
      } finally {
        globalThis.fetch = originalFetch;
        __resetAdminNewUserEmailDedupeForTests();
      }
    },
  );
});

test("integration: Production recipient routing (admin inbox + member welcome)", async () => {
  await withEnv(
    {
      RESEND_API_KEY: "test-resend-key",
      ADMIN_NOTIFICATION_EMAIL: "prod-admin@firenepal.com",
      ADMIN_NOTIFICATION_TEST_EMAIL: "admin-test@example.com",
      USER_WELCOME_TEST_EMAIL: "welcome-test@example.com",
      RESEND_FROM_EMAIL: "FIRE Nepal <onboarding@firenepal.com>",
      VERCEL_ENV: "production",
    },
    async () => {
      assert.equal(resolveAdminNotificationDelivery().mode, "production");
      assert.equal(resolveAdminNotificationDelivery().to, "prod-admin@firenepal.com");
      assert.equal(resolveWelcomeNotificationDelivery("member@example.com").mode, "production");
      assert.equal(resolveWelcomeNotificationDelivery("member@example.com").to, "member@example.com");

      const {
        __resetAdminNewUserEmailDedupeForTests,
        sendAdminNewUserEmail,
      } = await import("../src/lib/admin-notifications.ts");
      __resetAdminNewUserEmailDedupeForTests();

      let sendCount = 0;
      /** @type {any[]} */
      const payloads = [];
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async (input, init) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : String(input.url ?? input);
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
        const result = await sendAdminNewUserEmail({
          name: "Integration User",
          email: "member@example.com",
          userId,
          registeredAtIso: "2026-12-07T09:52:54.000Z",
          admin,
          skipIdWait: true,
        });
        assert.equal(result.ok, true);
        assert.equal(sendCount, 2);
        assert.deepEqual(payloads[0].to, ["prod-admin@firenepal.com"]);
        assert.deepEqual(payloads[1].to, ["member@example.com"]);
        assert.notEqual(payloads[0].to[0], "admin-test@example.com");
        assert.notEqual(payloads[1].to[0], "welcome-test@example.com");
        assert.equal(rows.get("admin_new_member")?.delivery_status, "sent");
        assert.equal(rows.get("user_welcome")?.delivery_status, "sent");
      } finally {
        globalThis.fetch = originalFetch;
        __resetAdminNewUserEmailDedupeForTests();
      }
    },
  );
});

test("integration: Preview never uses Production admin/member inboxes", async () => {
  await withEnv(
    {
      ADMIN_NOTIFICATION_EMAIL: "prod-admin@firenepal.com",
      ADMIN_NOTIFICATION_TEST_EMAIL: "admin-test@example.com",
      USER_WELCOME_TEST_EMAIL: "welcome-test@example.com",
      VERCEL_ENV: "preview",
    },
    async () => {
      const admin = resolveAdminNotificationDelivery();
      const welcome = resolveWelcomeNotificationDelivery("member@example.com");
      assert.equal(admin.mode, "test");
      assert.equal(admin.to, "admin-test@example.com");
      assert.equal(welcome.mode, "test");
      assert.equal(welcome.to, "welcome-test@example.com");
      assert.notEqual(admin.to, "prod-admin@firenepal.com");
      assert.notEqual(welcome.to, "member@example.com");
    },
  );
});

test("integration: Preview test_recipient does not suppress Production re-delivery", async () => {
  await withEnv(
    {
      RESEND_API_KEY: "test-resend-key",
      ADMIN_NOTIFICATION_EMAIL: "prod-admin@firenepal.com",
      RESEND_FROM_EMAIL: "FIRE Nepal <onboarding@firenepal.com>",
      VERCEL_ENV: "production",
      ADMIN_NOTIFICATION_TEST_EMAIL: undefined,
      USER_WELCOME_TEST_EMAIL: undefined,
    },
    async () => {
      const {
        __resetAdminNewUserEmailDedupeForTests,
        sendAdminNewUserEmail,
      } = await import("../src/lib/admin-notifications.ts");
      __resetAdminNewUserEmailDedupeForTests();

      let sendCount = 0;
      /** @type {any[]} */
      const payloads = [];
      const originalFetch = globalThis.fetch;
      globalThis.fetch = async (input, init) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : String(input.url ?? input);
        if (url.includes("api.resend.com/emails")) {
          sendCount += 1;
          payloads.push(JSON.parse(String(init?.body ?? "{}")));
          return new Response(JSON.stringify({ id: `re_iso_${sendCount}` }), {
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
          email: "member@example.com",
          delivery_status: "sent",
          attempt_count: 1,
          max_attempts: 5,
          idempotency_key: "admin-new-member:" + userId,
          fire_nepal_id: "FN-2026-009999",
          registration_method: "Email / Password",
          notification_type: "admin_new_member",
          next_retry_at: null,
          subject: "Admin",
          provider_message: "test_recipient",
          resend_id: "re_preview_admin",
        });
        rows.set("user_welcome", {
          id: "row-welcome",
          user_id: userId,
          email: "member@example.com",
          delivery_status: "sent",
          attempt_count: 1,
          max_attempts: 5,
          idempotency_key: "user-welcome:" + userId,
          fire_nepal_id: "FN-2026-009999",
          registration_method: "Email / Password",
          notification_type: "user_welcome",
          next_retry_at: null,
          subject: "Welcome",
          provider_message: "test_recipient",
          resend_id: "re_preview_welcome",
        });

        const result = await sendAdminNewUserEmail({
          name: "Integration User",
          email: "member@example.com",
          userId,
          registeredAtIso: "2026-12-07T09:52:54.000Z",
          admin,
          processExistingOnly: true,
          skipIdWait: true,
        });
        assert.equal(result.ok, true);
        assert.equal(sendCount, 2);
        assert.deepEqual(payloads[0].to, ["prod-admin@firenepal.com"]);
        assert.deepEqual(payloads[1].to, ["member@example.com"]);
      } finally {
        globalThis.fetch = originalFetch;
        __resetAdminNewUserEmailDedupeForTests();
      }
    },
  );
});

test("integration: Resend failure leaves registration path non-throwing and durable pending/failed", async () => {
  await withEnv(
    {
      RESEND_API_KEY: "test-resend-key",
      ADMIN_NOTIFICATION_EMAIL: "prod-admin@firenepal.com",
      RESEND_FROM_EMAIL: "FIRE Nepal <onboarding@firenepal.com>",
      VERCEL_ENV: "production",
    },
    async () => {
      const {
        __resetAdminNewUserEmailDedupeForTests,
        sendAdminNewUserEmail,
      } = await import("../src/lib/admin-notifications.ts");
      __resetAdminNewUserEmailDedupeForTests();

      const originalFetch = globalThis.fetch;
      globalThis.fetch = async (input) => {
        const url =
          typeof input === "string" ? input : input instanceof URL ? input.href : String(input.url ?? input);
        if (url.includes("api.resend.com/emails")) {
          return new Response(JSON.stringify({ message: "provider_down" }), {
            status: 503,
            headers: { "Content-Type": "application/json" },
          });
        }
        return originalFetch(input);
      };

      try {
        const { admin, rows, inserts, userId } = mockOutboxAdmin({ emailConfirmed: true });
        const result = await sendAdminNewUserEmail({
          name: "Integration User",
          email: "member@example.com",
          userId,
          registeredAtIso: "2026-12-07T09:52:54.000Z",
          admin,
          skipIdWait: true,
        });
        // Fail-open: helper never throws; durable rows exist for later retry.
        assert.equal(result.ok, false);
        assert.equal(result.reason, "send_failed");
        assert.ok(inserts.length >= 2, "outbox rows must still be enqueued");
        assert.equal(rows.get("admin_new_member")?.delivery_status, "failed");
        assert.equal(rows.get("user_welcome")?.delivery_status, "failed");
      } finally {
        globalThis.fetch = originalFetch;
        __resetAdminNewUserEmailDedupeForTests();
      }
    },
  );
});
