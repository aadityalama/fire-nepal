/**
 * Type-aware profile avatar + cookie recovery unit tests.
 * Run: npx tsx --test scripts/profile-avatar-auth.test.mjs
 */

import assert from "node:assert/strict";
import test from "node:test";
import {
  isDataImageUrl,
  isHttpsImageUrl,
  profileAvatarObjectPath,
  sanitizeAvatarForClientMirror,
  sanitizeAvatarUrlForProfileWrite,
} from "../src/lib/profile-avatar.ts";
import {
  AUTH_COOKIE_CHUNK_WARN_THRESHOLD,
  AUTH_COOKIE_HEADER_BYTE_LIMIT,
  countSupabaseAuthTokenCookies,
  evaluateAuthCookieWrite,
  isSupabaseAuthTokenCookieName,
  listSupabaseAuthTokenCookieNames,
  shouldRecoverOversizedAuthCookies,
} from "../src/lib/supabase/auth-cookie-recovery.ts";
import { isMiddlewareProtectedNextPath, sanitizeInternalNextPath } from "../src/lib/auth-redirect.ts";
import {
  shouldClearAuthCookiesOnWriteRefusal,
} from "../src/lib/supabase/auth-cookie-recovery.ts";

test("sanitizeAvatarForClientMirror strips data URLs", () => {
  assert.equal(sanitizeAvatarForClientMirror("data:image/png;base64,aaa"), null);
  assert.equal(
    sanitizeAvatarForClientMirror("https://cdn.example.com/a.jpg"),
    "https://cdn.example.com/a.jpg",
  );
});

test("sanitizeAvatarUrlForProfileWrite rejects data URLs", () => {
  assert.throws(() => sanitizeAvatarUrlForProfileWrite("data:image/jpeg;base64,aaa"));
  assert.equal(
    sanitizeAvatarUrlForProfileWrite("https://x.supabase.co/storage/v1/object/public/profile_avatars/u/a.jpg"),
    "https://x.supabase.co/storage/v1/object/public/profile_avatars/u/a.jpg",
  );
});

test("profileAvatarObjectPath is user-owned", () => {
  assert.equal(profileAvatarObjectPath("user-1", "png"), "user-1/avatar.png");
});

test("isDataImageUrl / isHttpsImageUrl", () => {
  assert.equal(isDataImageUrl("data:image/webp;base64,x"), true);
  assert.equal(isHttpsImageUrl("http://insecure.example/a.jpg"), false);
  assert.equal(isHttpsImageUrl("https://secure.example/a.jpg"), true);
});

test("oversized auth cookie recovery threshold", () => {
  const names = Array.from({ length: AUTH_COOKIE_CHUNK_WARN_THRESHOLD + 1 }, (_, i) =>
    i === 0 ? "sb-abc123xyz-auth-token" : `sb-abc123xyz-auth-token.${i - 1}`,
  );
  assert.equal(shouldRecoverOversizedAuthCookies(names), true);
  assert.equal(countSupabaseAuthTokenCookies(names), AUTH_COOKIE_CHUNK_WARN_THRESHOLD + 1);
  assert.deepEqual(listSupabaseAuthTokenCookieNames(["fn_session", ...names]).length, names.length);
  assert.equal(isSupabaseAuthTokenCookieName("sb-abc123xyz-code-verifier"), false);
});

test("sanitizeInternalNextPath still blocks auth loops", () => {
  assert.equal(sanitizeInternalNextPath("/login"), "/hub");
  assert.equal(sanitizeInternalNextPath("/smart-reminders"), "/smart-reminders");
  assert.equal(sanitizeInternalNextPath("//evil.com"), "/hub");
});

test("isMiddlewareProtectedNextPath covers My Profile", () => {
  assert.equal(isMiddlewareProtectedNextPath("/dashboard/profile"), true);
  assert.equal(isMiddlewareProtectedNextPath("/dashboard/profile?edit=1"), true);
  assert.equal(isMiddlewareProtectedNextPath("/cashflow-dashboard"), false);
  assert.equal(isMiddlewareProtectedNextPath("/hub"), true);
});

test("shouldClearAuthCookiesOnWriteRefusal preserves small sessions", () => {
  assert.equal(
    shouldClearAuthCookiesOnWriteRefusal([{ name: "sb-abc123xyz-auth-token", value: "ok" }]),
    false,
  );
  const oversized = Array.from({ length: AUTH_COOKIE_CHUNK_WARN_THRESHOLD + 1 }, (_, i) => ({
    name: i === 0 ? "sb-abc123xyz-auth-token" : `sb-abc123xyz-auth-token.${i - 1}`,
    value: "x",
  }));
  assert.equal(shouldClearAuthCookiesOnWriteRefusal(oversized), true);
});

test("pre-persist evaluateAuthCookieWrite rejects oversized payloads", () => {
  const incoming = Array.from({ length: AUTH_COOKIE_CHUNK_WARN_THRESHOLD + 1 }, (_, i) => ({
    name: i === 0 ? "sb-projid1-auth-token" : `sb-projid1-auth-token.${i}`,
    value: "x".repeat(100),
  }));
  const decision = evaluateAuthCookieWrite([], incoming);
  assert.equal(decision.ok, false);
  if (!decision.ok) assert.equal(decision.reason, "chunk_count");

  const ok = evaluateAuthCookieWrite([], [{ name: "sb-projid1-auth-token", value: "ok" }]);
  assert.equal(ok.ok, true);

  const fat = evaluateAuthCookieWrite(
    [],
    [{ name: "sb-projid1-auth-token", value: "y".repeat(AUTH_COOKIE_HEADER_BYTE_LIMIT + 100) }],
  );
  assert.equal(fat.ok, false);
  if (!fat.ok) assert.equal(fat.reason, "header_bytes");
});

test("avatar optimization constants stay aligned with Storage policy", async () => {
  const {
    PROFILE_AVATAR_MAX_BYTES,
    PROFILE_AVATAR_MAX_EDGE_PX,
    PROFILE_AVATAR_OPTIMIZED_MAX_BYTES,
    PROFILE_AVATAR_OUTPUT_MIME,
    PROFILE_AVATAR_PENDING_MAX_CHARS,
  } = await import("../src/lib/profile-avatar.ts");
  assert.equal(PROFILE_AVATAR_MAX_BYTES, 5 * 1024 * 1024);
  assert.equal(PROFILE_AVATAR_MAX_EDGE_PX, 512);
  assert.equal(PROFILE_AVATAR_OPTIMIZED_MAX_BYTES, 200 * 1024);
  assert.equal(PROFILE_AVATAR_OUTPUT_MIME, "image/webp");
  assert.ok(PROFILE_AVATAR_PENDING_MAX_CHARS <= 500_000);
});
