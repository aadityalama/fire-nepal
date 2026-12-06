#!/usr/bin/env node
/**
 * Passkey staging Resend + cron isolation regressions.
 * Proves Production and other Preview branches stay unchanged.
 *
 * Run: npx tsx --test scripts/passkey-staging-isolation.test.mjs
 */
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import {
  evaluatePasskeyStagingSideEffects,
  FIRE_NEPAL_DEFAULT_PRODUCTION_SUPABASE_REF,
  FIRE_PASSKEY_STAGING_DEFAULT_GIT_REF,
  isPasskeyStagingSideEffectsBlocked,
  parseSupabaseProjectRef,
} from "../src/lib/passkey-staging-isolation.ts";
import {
  isOutboundResendAllowed,
  isResendApiKeyConfigured,
  sendEmailViaResend,
} from "../src/lib/resend-api.ts";
import { blockedPasskeyStagingCronResponse } from "../src/lib/cron/passkey-staging-cron-guard.ts";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const PROD_REF = FIRE_NEPAL_DEFAULT_PRODUCTION_SUPABASE_REF;
const STAGING_REF = "b745stagingrefxx";
const PROD_URL = `https://${PROD_REF}.supabase.co`;
const STAGING_URL = `https://${STAGING_REF}.supabase.co`;

const KEYS = [
  "VERCEL_ENV",
  "VERCEL_GIT_COMMIT_REF",
  "FIRE_PASSKEY_STAGING_ISOLATION",
  "FIRE_PASSKEY_STAGING_GIT_REF",
  "FIRE_NEPAL_PRODUCTION_SUPABASE_REF",
  "FIRE_NEPAL_STAGING_SUPABASE_REF",
  "STAGING_SUPABASE_PROJECT_REF",
  "NEXT_PUBLIC_SUPABASE_URL",
  "RESEND_API_KEY",
];

function snapshotEnv() {
  /** @type {Record<string, string | undefined>} */
  const snap = {};
  for (const k of KEYS) snap[k] = process.env[k];
  return snap;
}

/** @param {Record<string, string | undefined>} snap */
function restoreEnv(snap) {
  for (const k of KEYS) {
    if (snap[k] === undefined) delete process.env[k];
    else process.env[k] = snap[k];
  }
}

/** @param {Record<string, string | undefined>} values */
function applyEnv(values) {
  for (const k of KEYS) delete process.env[k];
  for (const [k, v] of Object.entries(values)) {
    if (v !== undefined) process.env[k] = v;
  }
}

describe("parseSupabaseProjectRef", () => {
  it("parses API and db hosts", () => {
    assert.equal(parseSupabaseProjectRef(PROD_URL), PROD_REF);
    assert.equal(parseSupabaseProjectRef(`https://db.${STAGING_REF}.supabase.co`), STAGING_REF);
    assert.equal(parseSupabaseProjectRef(""), null);
  });
});

describe("evaluatePasskeyStagingSideEffects — Production unchanged", () => {
  it("never blocks Vercel Production even with isolation flag + staging URL", () => {
    const r = evaluatePasskeyStagingSideEffects({
      VERCEL_ENV: "production",
      FIRE_PASSKEY_STAGING_ISOLATION: "1",
      NEXT_PUBLIC_SUPABASE_URL: STAGING_URL,
      VERCEL_GIT_COMMIT_REF: FIRE_PASSKEY_STAGING_DEFAULT_GIT_REF,
      RESEND_API_KEY: "re_prod",
    });
    assert.equal(r.blocked, false);
    assert.equal(r.reason, "vercel_production");
  });

  it("never blocks when wired to production Supabase (other Preview)", () => {
    const r = evaluatePasskeyStagingSideEffects({
      VERCEL_ENV: "preview",
      VERCEL_GIT_COMMIT_REF: "some-other-feature-branch",
      NEXT_PUBLIC_SUPABASE_URL: PROD_URL,
      FIRE_PASSKEY_STAGING_ISOLATION: "1",
      RESEND_API_KEY: "re_preview",
    });
    assert.equal(r.blocked, false);
    assert.equal(r.reason, "production_supabase_url");
  });

  it("does not block unrelated Preview branches on non-prod URL without staging markers", () => {
    const r = evaluatePasskeyStagingSideEffects({
      VERCEL_ENV: "preview",
      VERCEL_GIT_COMMIT_REF: "cursor/unrelated-feature-abcd",
      NEXT_PUBLIC_SUPABASE_URL: `https://otherpreviewref123.supabase.co`,
      RESEND_API_KEY: "re_other",
    });
    assert.equal(r.blocked, false);
    assert.equal(r.reason, "not_blocked");
  });
});

describe("evaluatePasskeyStagingSideEffects — Passkey staging blocked", () => {
  it("blocks on Passkey staging git ref regardless of inherited Resend key", () => {
    const r = evaluatePasskeyStagingSideEffects({
      VERCEL_ENV: "preview",
      VERCEL_GIT_COMMIT_REF: FIRE_PASSKEY_STAGING_DEFAULT_GIT_REF,
      NEXT_PUBLIC_SUPABASE_URL: STAGING_URL,
      RESEND_API_KEY: "re_inherited_prod_key",
    });
    assert.equal(r.blocked, true);
    assert.equal(r.reason, "passkey_staging_git_ref");
    assert.equal(isPasskeyStagingSideEffectsBlocked({
      VERCEL_ENV: "preview",
      VERCEL_GIT_COMMIT_REF: FIRE_PASSKEY_STAGING_DEFAULT_GIT_REF,
      NEXT_PUBLIC_SUPABASE_URL: STAGING_URL,
    }), true);
  });

  it("blocks when explicit isolation flag is set", () => {
    const r = evaluatePasskeyStagingSideEffects({
      VERCEL_ENV: "preview",
      VERCEL_GIT_COMMIT_REF: "local-dev",
      FIRE_PASSKEY_STAGING_ISOLATION: "block",
      NEXT_PUBLIC_SUPABASE_URL: STAGING_URL,
    });
    assert.equal(r.blocked, true);
    assert.equal(r.reason, "explicit_isolation_flag");
  });

  it("blocks when declared staging project ref matches live URL", () => {
    const r = evaluatePasskeyStagingSideEffects({
      VERCEL_ENV: "preview",
      VERCEL_GIT_COMMIT_REF: "feature/other",
      FIRE_NEPAL_STAGING_SUPABASE_REF: STAGING_REF,
      NEXT_PUBLIC_SUPABASE_URL: STAGING_URL,
    });
    assert.equal(r.blocked, true);
    assert.equal(r.reason, "staging_supabase_ref_match");
  });

  it("honors explicit allow override", () => {
    const r = evaluatePasskeyStagingSideEffects({
      VERCEL_ENV: "preview",
      VERCEL_GIT_COMMIT_REF: FIRE_PASSKEY_STAGING_DEFAULT_GIT_REF,
      FIRE_PASSKEY_STAGING_ISOLATION: "allow",
      NEXT_PUBLIC_SUPABASE_URL: STAGING_URL,
    });
    assert.equal(r.blocked, false);
    assert.equal(r.reason, "explicit_allow");
  });
});

describe("sendEmailViaResend isolation", () => {
  it("Production-like env still sends when key is set (behavior unchanged)", async () => {
    const snap = snapshotEnv();
    const prevFetch = globalThis.fetch;
    try {
      applyEnv({
        VERCEL_ENV: "production",
        NEXT_PUBLIC_SUPABASE_URL: PROD_URL,
        RESEND_API_KEY: "re_test_prod",
      });
      assert.equal(isResendApiKeyConfigured(), true);
      assert.equal(isOutboundResendAllowed(), true);

      let called = 0;
      globalThis.fetch = async (url) => {
        called += 1;
        assert.match(String(url), /api\.resend\.com\/emails/);
        return new Response(JSON.stringify({ id: "re_ok" }), { status: 200 });
      };

      const result = await sendEmailViaResend({
        from: "FIRE Nepal <onboarding@fire-nepal.com>",
        to: ["user@example.com"],
        subject: "prod",
        html: "<p>x</p>",
        text: "x",
      });
      assert.equal(result.ok, true);
      assert.equal(called, 1);
    } finally {
      globalThis.fetch = prevFetch;
      restoreEnv(snap);
    }
  });

  it("other Preview with production Supabase still sends", async () => {
    const snap = snapshotEnv();
    const prevFetch = globalThis.fetch;
    try {
      applyEnv({
        VERCEL_ENV: "preview",
        VERCEL_GIT_COMMIT_REF: "cursor/other-preview-zzzz",
        NEXT_PUBLIC_SUPABASE_URL: PROD_URL,
        RESEND_API_KEY: "re_test_other_preview",
      });
      assert.equal(isOutboundResendAllowed(), true);

      let called = 0;
      globalThis.fetch = async () => {
        called += 1;
        return new Response(JSON.stringify({ id: "re_other" }), { status: 200 });
      };

      const result = await sendEmailViaResend({
        from: "FIRE Nepal <onboarding@fire-nepal.com>",
        to: ["user@example.com"],
        subject: "other-preview",
        html: "<p>x</p>",
        text: "x",
      });
      assert.equal(result.ok, true);
      assert.equal(called, 1);
    } finally {
      globalThis.fetch = prevFetch;
      restoreEnv(snap);
    }
  });

  it("Passkey staging blocks outbound Resend even with inherited key", async () => {
    const snap = snapshotEnv();
    const prevFetch = globalThis.fetch;
    try {
      applyEnv({
        VERCEL_ENV: "preview",
        VERCEL_GIT_COMMIT_REF: FIRE_PASSKEY_STAGING_DEFAULT_GIT_REF,
        NEXT_PUBLIC_SUPABASE_URL: STAGING_URL,
        RESEND_API_KEY: "re_inherited",
      });
      assert.equal(isResendApiKeyConfigured(), true);
      assert.equal(isOutboundResendAllowed(), false);

      let called = 0;
      globalThis.fetch = async () => {
        called += 1;
        return new Response(JSON.stringify({ id: "should_not" }), { status: 200 });
      };

      const result = await sendEmailViaResend({
        from: "FIRE Nepal <onboarding@fire-nepal.com>",
        to: ["admin@example.com"],
        subject: "should-block",
        html: "<p>x</p>",
        text: "x",
      });
      assert.equal(result.ok, false);
      assert.match(result.message, /Passkey staging/i);
      assert.equal(called, 0);
    } finally {
      globalThis.fetch = prevFetch;
      restoreEnv(snap);
    }
  });
});

describe("cron guard", () => {
  it("returns null on Production (unchanged)", () => {
    const snap = snapshotEnv();
    try {
      applyEnv({
        VERCEL_ENV: "production",
        NEXT_PUBLIC_SUPABASE_URL: PROD_URL,
        VERCEL_GIT_COMMIT_REF: FIRE_PASSKEY_STAGING_DEFAULT_GIT_REF,
        FIRE_PASSKEY_STAGING_ISOLATION: "1",
      });
      assert.equal(blockedPasskeyStagingCronResponse(), null);
    } finally {
      restoreEnv(snap);
    }
  });

  it("returns null on other Preview with production Supabase", () => {
    const snap = snapshotEnv();
    try {
      applyEnv({
        VERCEL_ENV: "preview",
        VERCEL_GIT_COMMIT_REF: "cursor/docs-fix-aaaa",
        NEXT_PUBLIC_SUPABASE_URL: PROD_URL,
      });
      assert.equal(blockedPasskeyStagingCronResponse(), null);
    } finally {
      restoreEnv(snap);
    }
  });

  it("returns 403 on Passkey staging even if CRON_SECRET would authorize", async () => {
    const snap = snapshotEnv();
    try {
      applyEnv({
        VERCEL_ENV: "preview",
        VERCEL_GIT_COMMIT_REF: FIRE_PASSKEY_STAGING_DEFAULT_GIT_REF,
        NEXT_PUBLIC_SUPABASE_URL: STAGING_URL,
        RESEND_API_KEY: "re_x",
      });
      const res = blockedPasskeyStagingCronResponse();
      assert.ok(res);
      assert.equal(res.status, 403);
      const body = await res.json();
      assert.equal(body.ok, false);
      assert.equal(body.code, "PASSKEY_STAGING_CRON_BLOCKED");
    } finally {
      restoreEnv(snap);
    }
  });
});

describe("cron route wiring", () => {
  it("every app/api/cron/*/route.ts calls blockedPasskeyStagingCronResponse first", () => {
    const cronDir = join(root, "app/api/cron");
    const routes = readdirSync(cronDir, { withFileTypes: true })
      .filter((d) => d.isDirectory())
      .map((d) => join(cronDir, d.name, "route.ts"));
    assert.ok(routes.length >= 8, `expected >=8 cron routes, found ${routes.length}`);
    for (const routePath of routes) {
      const src = readFileSync(routePath, "utf8");
      assert.match(
        src,
        /blockedPasskeyStagingCronResponse/,
        `${routePath} must import/use Passkey staging cron guard`,
      );
      assert.match(
        src,
        /const stagingBlocked = blockedPasskeyStagingCronResponse\(\);\s*\n\s*if \(stagingBlocked\) return stagingBlocked;/,
        `${routePath}: guard must short-circuit before cron auth/work`,
      );
      const guardIdx = src.indexOf("const stagingBlocked = blockedPasskeyStagingCronResponse()");
      const runtimeSecretIdx = src.indexOf("process.env.CRON_SECRET", guardIdx);
      assert.ok(guardIdx >= 0, `${routePath}: missing guard call`);
      assert.ok(
        runtimeSecretIdx < 0 || guardIdx < runtimeSecretIdx,
        `${routePath}: guard must run before process.env.CRON_SECRET`,
      );
    }
  });
});
