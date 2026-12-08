# Password reset email delivery (FIRE Nepal)

This document ties **observable behavior** to **official provider rules**, lists **exact dashboard steps** for a production fix (Resend SMTP in Supabase), and maps **application code** to the reset flow. It does **not** substitute for reading your own Vercel and Supabase logs once per incident.

## Product flow (current)

1. `/forgot-password` → `POST /api/auth/request-password-reset` → Supabase `resetPasswordForEmail`
2. User receives branded recovery email (GoTrue template) with **six-digit `{{ .Token }}`** and **Reset Password** button (`{{ .ConfirmationURL }}`)
3. **Either** enter OTP on `/reset-password` (`POST /api/auth/verify-recovery-otp` → `verifyOtp` type `recovery`) **or** open the email link (`/auth/callback` → `/reset-password?mode=set`)
4. Set password (`POST /api/auth/complete-password-reset` → `updateUser({ password })`) → global sign-out → `/login?reset=1`
5. Optional Resend security notice (app `RESEND_API_KEY`) — never includes passwords or tokens

Legacy (no Supabase env): `/api/auth/forgot-password` + Resend OTP + `/api/auth/reset-password` (local/dev only; blocked in production).

## Code path (definitive)

| Step | Where |
|------|--------|
| User submits email | `src/components/product/auth/ForgotPasswordScreen.tsx` → `POST /api/auth/request-password-reset` when `isSupabaseConfigured()` |
| Origin for `redirectTo` | `getSiteOriginForServerAuthRedirect(req)` in `src/lib/public-site-url.ts`: **`NEXT_PUBLIC_SITE_URL`** (trimmed, no trailing slash) if set; otherwise `new URL(request.url).origin` |
| Supabase call | `app/api/auth/request-password-reset/route.ts` → `supabase.auth.resetPasswordForEmail(email, { redirectTo })` with `redirectTo` = `{origin}/auth/callback?next=` + encoded `/reset-password?mode=set` |
| OTP verify | `app/api/auth/verify-recovery-otp/route.ts` → `verifyOtp({ email, token, type: "recovery" })` |
| Password update | `app/api/auth/complete-password-reset/route.ts` → `updateUser({ password })` + `signOut({ scope: "global" })` |
| Branded GoTrue HTML | `docs/email-templates/supabase-password-recovery.html` + `src/auth/server/password-recovery-email-template.ts` |
| Vercel structured logs | Prefix **`[FIRE Nepal auth][request-password-reset]`** with JSON events: `reset_request_received`, `supabase_reset_attempt`, **`supabase_reset_accepted`**, **`supabase_reset_rejected`** (masked email only — never OTP/token) |

**Important:** `supabase_reset_accepted` means the **Supabase Auth API returned no error** to the JS client for `resetPasswordForEmail`. It does **not** prove the message reached the recipient’s MX server or inbox. Inbox delivery is entirely **Supabase Auth mail configuration + DNS + recipient filters**.

## Official root cause: Supabase built-in (“default”) email

Supabase documents that the **default / built-in SMTP** is **not for production** and imposes strict rules. In particular (verbatim meaning from their guide):

- Without **custom SMTP**, Auth is restricted to **pre-authorized addresses** tied to the **organization team**.
- Non–team-member addresses are refused with the error message **`Email address not authorized`**.

Source: [Send emails with custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp) (Supabase Docs).

**Conclusion you can verify (not guess):**

1. In **Vercel → Logs**, search for `supabase_reset_rejected`. If you see **`Email address not authorized`** (or similar) in `message`, the root cause matches Supabase’s documented built-in restriction for that recipient.
2. If you see **`supabase_reset_accepted`** for a **non–team** Gmail address while still on built-in mail, pull **Supabase Auth / mail logs** for the same timestamp; the HTTP layer may still accept the reset request while mail policy blocks delivery (confirm in Supabase project logs/support). The **durable production fix** remains: **custom SMTP**.

## What to verify (checklist)

### 1. Vercel Production — `NEXT_PUBLIC_SITE_URL`

- **Vercel → Project → Settings → Environment Variables → Production**
- Set to the canonical HTTPS origin, e.g. `https://firenepal.com` (no trailing slash).
- **Redeploy** after changes (`NEXT_PUBLIC_*` is baked into the client at build time).

### 2. Supabase — URL configuration

- **Authentication → URL configuration**
- **Site URL**: production site (e.g. `https://firenepal.com`).
- **Redirect URLs**: must include the exact callback used in email links, e.g. `https://firenepal.com/auth/callback` (and `www` if you use it).

Mismatch here typically yields **`supabase_reset_rejected`** (allowlist / redirect errors), not silent inbox success.

### 3. Supabase — Email / SMTP

- **Authentication → Emails** (labels may vary by dashboard version) / **SMTP Settings**
- If **only** built-in email is enabled, treat it as **non-production** per Supabase and migrate to **custom SMTP** for real users.

### 4. Supabase — Reset password template

1. Open **Authentication → Email Templates → Reset password**
2. Subject: `Reset your FIRE Nepal password`
3. Paste HTML from **`docs/email-templates/supabase-password-recovery.html`** (or generate via `buildSupabaseRecoveryEmailHtml()`)
4. Confirm the body includes **`{{ .Token }}`** and **`{{ .ConfirmationURL }}`**

### 5. OTP expiration (optional 10 minutes)

- **Authentication → Providers → Email → Email OTP expiration**
- Target **600 seconds (10 minutes)** only if product accepts the same window for **sign-up / magic-link** emails (this setting is project-wide).
- Do **not** change production Auth settings from CI/agents without approval.

### 6. Security notification (password changed)

- Prefer enabling Supabase’s built-in **Password changed** security email in the Auth email settings.
- The app also attempts a Resend notice via `sendPasswordChangedSecurityNotice` when `RESEND_API_KEY` is set (no secrets in the body).

### 7. Production logs (Vercel)

Filter logs for:

- `supabase_reset_accepted` → GoTrue returned no error to the app for this call.
- `supabase_reset_rejected` → inspect JSON fields **`message`**, **`code`**, **`status`**.
- `verify_ok` / `verify_rejected` under `[verify-recovery-otp]` (never logs the OTP).
- `password_updated` under `[complete-password-reset]`.

This repository **cannot** read your Vercel or Supabase dashboards; operators must capture one failing request’s log line for a definitive incident readout.

## Permanent fix: Resend SMTP inside Supabase

Auth emails (including password reset) are sent by **Supabase Auth’s mailer**, not by this app’s `RESEND_API_KEY` used for legacy OTP / cron (see `docs/SUPABASE.md`). The production pattern is: **Resend account + verified domain → Supabase “Custom SMTP”**.

### Resend — account and API key

1. Create or use a Resend account.
2. Create an **API key** (used as SMTP password below).
3. **Domains → Add domain** (e.g. `firenepal.com` or a subdomain such as `auth.firenepal.com`). Resend recommends sending from a **subdomain** for reputation isolation.

### DNS records (exact values)

**You cannot copy generic TXT values from this repo** — Resend generates **per-domain** DKIM (and related) host/value pairs.

1. In **Resend → Domains → [your domain] → Records** (or equivalent), Resend lists the exact **TXT** / **MX** records to add at your DNS host.
2. Click **Verify** in Resend until the domain shows **verified** for sending.
3. Optionally add **DMARC** (your policy), e.g. a TXT record at `_dmarc.yourdomain` — Supabase recommends SPF, DKIM, and DMARC for deliverability: same [custom SMTP guide](https://supabase.com/docs/guides/auth/auth-smtp).

### Resend — SMTP parameters (authoritative)

From [Resend: Send emails with SMTP](https://resend.com/docs/send-with-smtp):

| Field | Value |
|--------|--------|
| Host | `smtp.resend.com` |
| Port | `465` (SMTPS) or `587` (STARTTLS), or other documented ports |
| Username | `resend` |
| Password | Your Resend **API key** |

Security modes are documented in Resend’s port table (465 = implicit TLS; 587 = STARTTLS).

### Supabase — SMTP settings (map to dashboard)

Supabase’s **Management API** field names (same guide) map conceptually to the dashboard:

| Supabase / API concept | Use with Resend |
|------------------------|-----------------|
| SMTP host | `smtp.resend.com` |
| SMTP port | `465` or `587` (match TLS mode) |
| SMTP user | `resend` |
| SMTP password | Resend API key |
| Sender / admin email | A **verified** address on your Resend domain, e.g. `auth@auth.firenepal.com` |
| Sender name | e.g. `FIRE Nepal` |

Enable **custom SMTP** in the Supabase dashboard and save.

After enabling custom SMTP, Supabase may apply a **low initial rate limit** (documented as on the order of **30 emails/hour** until you raise it). Adjust under **Authentication → Rate Limits** (or the current equivalent in your project).

Reference: [Send emails with custom SMTP](https://supabase.com/docs/guides/auth/auth-smtp).

## End-to-end test (operator — staging / authorized inbox only)

1. Configure Resend domain + Supabase custom SMTP as above.
2. Paste the branded Reset password template (includes OTP + button).
3. In staging (or production with an **authorized** test mailbox), request reset from `/forgot-password`.
4. Confirm **`supabase_reset_accepted`** in Vercel and a delivered message (inbox or spam first pass).
5. Verify OTP on `/reset-password` **and** separately verify the email link path.
6. Complete password update; confirm login with the new password and rejection of the old password.
7. Do **not** reset real member passwords without explicit authorization.

## Final report template (fill after you run checks)

| Item | Result |
|------|--------|
| Root cause | e.g. built-in SMTP team restriction / redirect error / rate limit / spam (from logs + Supabase docs) |
| Fix applied | e.g. custom SMTP (Resend) + domain verified + recovery template with Token + ConfirmationURL |
| Remaining issues | e.g. DMARC monitoring, separate auth subdomain, OTP expiry decision |
| Dashboard changes | Vercel env, Supabase SMTP, Redirect URLs, Reset template, Rate limits |
