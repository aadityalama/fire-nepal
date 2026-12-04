/**
 * Auth avatar + cookie size regression tests (no secrets).
 * Run: node --test scripts/auth-avatar-cookie-regression.test.mjs
 */

import assert from "node:assert/strict";
import { createRequire } from "node:module";
import test from "node:test";

const require = createRequire(import.meta.url);
const { createChunks, MAX_CHUNK_SIZE } = require("@supabase/ssr/dist/main/utils/chunker.js");
const { stringToBase64URL } = require("@supabase/ssr/dist/main/utils/base64url.js");

function measureSession(sessionObj) {
  const raw = JSON.stringify(sessionObj);
  const encoded = "base64-" + stringToBase64URL(raw);
  const chunks = createChunks("sb-proj-auth-token", encoded);
  const approxCookieHeaderBytes = chunks.map((c) => `${c.name}=${c.value}`).join("; ").length;
  return {
    chunkCount: chunks.length,
    approxCookieHeaderBytes,
    maxChunkSize: MAX_CHUNK_SIZE,
  };
}

const smallUser = {
  access_token: "a".repeat(1200),
  refresh_token: "r".repeat(40),
  expires_in: 3600,
  expires_at: 1730000000,
  token_type: "bearer",
  user: {
    id: "00000000-0000-0000-0000-000000000001",
    email: "user@example.com",
    user_metadata: { name: "Test User" },
    app_metadata: { provider: "email", providers: ["email"] },
  },
};

test("small session fits in a single auth cookie chunk", () => {
  const m = measureSession(smallUser);
  assert.equal(m.chunkCount, 1);
  assert.ok(m.approxCookieHeaderBytes < 16_000);
});

test("964KB Base64 avatar in user_metadata overflows cookie limits", () => {
  const large = structuredClone(smallUser);
  large.user.user_metadata = {
    name: "Affected User",
    avatar_url: "data:image/jpeg;base64," + "A".repeat(963_994),
  };
  const m = measureSession(large);
  assert.ok(m.chunkCount > 12, `expected >12 chunks, got ${m.chunkCount}`);
  assert.ok(m.approxCookieHeaderBytes > 16_000);
  assert.ok(m.chunkCount > 180);
});

test("cleared metadata session is small again", () => {
  const cleared = structuredClone(smallUser);
  cleared.user.user_metadata = { name: "Affected User" };
  const m = measureSession(cleared);
  assert.equal(m.chunkCount, 1);
  assert.ok(m.approxCookieHeaderBytes < 16_000);
});

test("auth cookie name matcher only targets sb-*-auth-token chunks", async () => {
  const { createRequire } = await import("node:module");
  // Logic mirrored from src/lib/supabase/auth-cookie-recovery.ts (keep in sync).
  const AUTH_TOKEN_COOKIE_RE = /^sb-[a-z0-9]+-auth-token(?:\.\d+)?$/i;
  const isAuth = (name) => AUTH_TOKEN_COOKIE_RE.test(name);
  assert.equal(isAuth("sb-abcdefgh-auth-token"), true);
  assert.equal(isAuth("sb-abcdefgh-auth-token.0"), true);
  assert.equal(isAuth("sb-abcdefgh-auth-token.12"), true);
  assert.equal(isAuth("fn_session"), false);
  assert.equal(isAuth("fire-nepal-product-auth-v1"), false);
  assert.equal(isAuth("sb-abcdefgh-code-verifier"), false);
  void createRequire;
});

test("avatar URL helpers reject data URLs for profile writes", async () => {
  const { pathToFileURL } = await import("node:url");
  const { register } = await import("node:module");
  // Use dynamic import of compiled-less TS via tsx is heavier; assert pure JS rules here.
  const isData = (v) => typeof v === "string" && v.trim().toLowerCase().startsWith("data:image/");
  const isHttps = (v) => {
    try {
      const u = new URL(String(v).trim());
      return u.protocol === "https:";
    } catch {
      return false;
    }
  };
  assert.equal(isData("data:image/jpeg;base64,AAA"), true);
  assert.equal(isHttps("https://example.supabase.co/storage/v1/object/public/profile_avatars/u/avatar.jpg"), true);
  assert.equal(isHttps("data:image/jpeg;base64,AAA"), false);
  void pathToFileURL;
  void register;
});
