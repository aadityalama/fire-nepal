#!/usr/bin/env node
/**
 * Password recovery helpers + branded email templates (no live Supabase/Resend calls).
 * Run: npx tsx --test scripts/password-recovery.test.mjs
 */
import assert from "node:assert/strict";
import test from "node:test";
import {
  PASSWORD_RECOVERY_GENERIC_OK,
  PASSWORD_RECOVERY_OTP_TARGET_MINUTES,
  PASSWORD_RECOVERY_SET_PATH,
  buildPasswordRecoveryRedirectTo,
  isValidRecoveryEmail,
  maskEmailForLogs,
  normalizeRecoveryEmail,
} from "../src/lib/auth/password-recovery.ts";
import {
  SUPABASE_RECOVERY_EMAIL_SUBJECT,
  buildLegacyPasswordResetOtpEmail,
  buildPasswordChangedSecurityEmail,
  buildSupabaseRecoveryEmailHtml,
  buildSupabaseRecoveryEmailText,
} from "../src/auth/server/password-recovery-email-template.ts";
import { scorePassword } from "../src/lib/auth/password-strength.ts";

test("normalize + validate recovery emails", () => {
  assert.equal(normalizeRecoveryEmail("  Ada@FireNepal.com "), "ada@firenepal.com");
  assert.equal(isValidRecoveryEmail("ada@firenepal.com"), true);
  assert.equal(isValidRecoveryEmail("not-an-email"), false);
  assert.equal(isValidRecoveryEmail("a@b"), false);
});

test("maskEmailForLogs never returns full local part for long locals", () => {
  const masked = maskEmailForLogs("aaditya@firenepal.com");
  assert.match(masked, /^aa…@firenepal\.com$/);
  assert.doesNotMatch(masked, /aaditya/);
});

test("buildPasswordRecoveryRedirectTo encodes set-password next path", () => {
  const url = buildPasswordRecoveryRedirectTo("https://www.firenepal.com/");
  assert.equal(
    url,
    `https://www.firenepal.com/auth/callback?next=${encodeURIComponent(PASSWORD_RECOVERY_SET_PATH)}`,
  );
  assert.match(url, /mode%3Dset|mode=set/);
});

test("generic OK copy avoids account enumeration phrasing", () => {
  assert.match(PASSWORD_RECOVERY_GENERIC_OK, /If an account exists/i);
  assert.doesNotMatch(PASSWORD_RECOVERY_GENERIC_OK, /not found|no account|doesn't exist/i);
});

test("Supabase recovery HTML includes token, CTA, expiry, warning, branding", () => {
  const html = buildSupabaseRecoveryEmailHtml({
    logoUrl: "https://www.firenepal.com/email-logo.png",
    expiresMinutes: PASSWORD_RECOVERY_OTP_TARGET_MINUTES,
  });
  assert.match(html, /\{\{\s*\.Token\s*\}\}/);
  assert.match(html, /\{\{\s*\.ConfirmationURL\s*\}\}/);
  assert.match(html, /Password Reset Request/);
  assert.match(html, /Reset My Password/);
  assert.match(html, /Security warning/i);
  assert.match(html, /Never share this OTP/i);
  assert.match(html, new RegExp(`${PASSWORD_RECOVERY_OTP_TARGET_MINUTES} minutes`));
  assert.match(html, /FIRE Nepal/);
  assert.match(html, /Financial Independence • Retire Early/);
  assert.match(html, /email-logo\.png/);
  assert.match(html, /\{\{\s*if \.Data\.name\s*\}\}/);
  assert.match(html, /\{\{\s*\.Data\.name\s*\}\}/);
  assert.match(html, /\{\{\s*else if \.Data\.full_name\s*\}\}/);
  assert.match(html, /Namaste!/);
  // Must not embed a sample OTP in the GoTrue template.
  assert.doesNotMatch(html, />\d{6}</);
  assert.doesNotMatch(html, /undefined|null|\[User/i);
});

test("Supabase recovery text includes token + confirmation URL placeholders", () => {
  const text = buildSupabaseRecoveryEmailText(10);
  assert.equal(SUPABASE_RECOVERY_EMAIL_SUBJECT.includes("FIRE Nepal"), true);
  assert.match(text, /\{\{\s*\.Token\s*\}\}/);
  assert.match(text, /\{\{\s*\.ConfirmationURL\s*\}\}/);
  assert.match(text, /Namaste/);
});

test("docs recovery HTML template stays paste-ready for Supabase", async () => {
  const { readFile } = await import("node:fs/promises");
  const html = await readFile(new URL("../docs/email-templates/supabase-password-recovery.html", import.meta.url), "utf8");
  assert.match(html, /Subject: Reset your FIRE Nepal password/);
  assert.match(html, /\{\{\s*\.Token\s*\}\}/);
  assert.match(html, /\{\{\s*\.ConfirmationURL\s*\}\}/);
  assert.match(html, /Reset My Password/);
  assert.match(html, /\{\{\s*if \.Data\.name\s*\}\}Namaste, \{\{\s*\.Data\.name\s*\}\}!/);
  assert.match(html, /https:\/\/www\.firenepal\.com\/email-logo\.png/);
  assert.match(html, /Financial Independence • Retire Early/);
  assert.doesNotMatch(html, /&nbsp;undefined|Namaste, \{\{\s*\.Data\.missing/);
});

test("legacy OTP email brands FIRE Nepal and includes expiry", () => {
  const built = buildLegacyPasswordResetOtpEmail({
    otp: "482910",
    expiresInMinutes: 5,
    logoUrl: "https://www.firenepal.com/email-logo.png",
    resetPageUrl: "https://www.firenepal.com/reset-password",
  });
  assert.match(built.subject, /482910/);
  assert.match(built.html, /Password Reset Request/);
  assert.match(built.html, /482910/);
  assert.match(built.html, /5 minutes/);
  assert.match(built.html, /Security warning/i);
  assert.match(built.text, /482910/);
});

test("password-changed security notice never includes secrets", () => {
  const built = buildPasswordChangedSecurityEmail({
    toEmail: "member@example.com",
    changedAtIso: "2026-12-08T11:00:00.000Z",
    logoUrl: "https://www.firenepal.com/email-logo.png",
    signInUrl: "https://www.firenepal.com/login",
  });
  assert.match(built.subject, /password was changed/i);
  assert.match(built.html, /member@example\.com/);
  assert.match(built.html, /Security notification/i);
  assert.match(built.html, /no passwords or codes are included/i);
  assert.doesNotMatch(built.html, /password=|token=/i);
  assert.doesNotMatch(built.text, /password=|Bearer |eyJ/);
  assert.doesNotMatch(built.subject, /\d{6}/);
});

test("scorePassword enforces existing 6-char minimum ladder", () => {
  assert.equal(scorePassword("").score, 0);
  assert.equal(scorePassword("abc").score, 0);
  assert.ok(scorePassword("abcdef").score >= 1);
  assert.ok(scorePassword("Abcdef12!xyz").score >= 3);
});
