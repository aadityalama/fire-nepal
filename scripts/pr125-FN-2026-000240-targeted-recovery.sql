-- =============================================================================
-- PR #125 — TARGETED recovery for FIRE Nepal ID FN-2026-000240 ONLY
-- Project: mnxxcewvgnohsavojdzu
--
-- DO NOT run against other members. DO NOT recreate/drop the outbox table.
-- DO NOT modify auth.users / user_profiles. Read-only SELECT first, then UPDATE.
--
-- Context (Asia/Seoul):
--   Admin row was mocked as "sent" (provider_message mock:non_production_env:preview).
--   Welcome row stuck pending (awaiting_email_verification) even though email_confirmed_at
--   was already set (2026-12-07 14:48 KST). next_retry_at was ~6h later.
--
-- After deploying the Preview fix that:
--   1) prefers *_TEST_EMAIL over mock,
--   2) marks mock as delivery_status=skipped (not sent),
--   3) reopens mock markers when real/test delivery is available,
--   4) releases welcome immediately on verify callback / email_verified notify,
-- you may either:
--   A) Re-trigger from Preview (preferred if code reopen path is live), OR
--   B) Run the UPDATE below, then POST the notify endpoint once.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 0) READ-ONLY inventory (safe)
-- ---------------------------------------------------------------------------
SELECT
  o.id,
  o.user_id,
  o.notification_type,
  o.delivery_status,
  o.provider_message,
  o.resend_id,
  o.fire_nepal_id,
  o.attempt_count,
  o.next_retry_at,
  o.sent_at,
  o.updated_at,
  p.fire_nepal_id AS profile_fire_nepal_id,
  u.email_confirmed_at
FROM public.admin_new_user_emails o
JOIN public.user_profiles p ON p.id = o.user_id
LEFT JOIN auth.users u ON u.id = o.user_id
WHERE p.fire_nepal_id = 'FN-2026-000240'
ORDER BY o.notification_type;

-- Expect:
--   admin_new_member: mock markers (mock:… / mock_…) and/or status sent|skipped
--   user_welcome: pending + awaiting_email_verification (or still pending)

-- ---------------------------------------------------------------------------
-- 1) TARGETED reopen (ONLY this FIRE Nepal ID + only mock/pending stuck rows)
-- ---------------------------------------------------------------------------
-- Admin: reopen mock "sent/skipped" so Preview test Resend can accept a real message.
UPDATE public.admin_new_user_emails o
SET
  delivery_status = 'pending',
  provider_message = 'manual_reopen_fn_2026_000240',
  resend_id = NULL,
  attempt_count = 0,
  next_retry_at = NOW(),
  updated_at = NOW()
FROM public.user_profiles p
WHERE o.user_id = p.id
  AND p.fire_nepal_id = 'FN-2026-000240'
  AND o.notification_type = 'admin_new_member'
  AND (
    COALESCE(o.provider_message, '') LIKE 'mock:%'
    OR COALESCE(o.resend_id, '') LIKE 'mock_%'
  );

-- Welcome: release verification deferral for this verified member only.
UPDATE public.admin_new_user_emails o
SET
  delivery_status = 'pending',
  provider_message = 'manual_release_after_verify_fn_2026_000240',
  resend_id = NULL,
  attempt_count = 0,
  next_retry_at = NOW(),
  updated_at = NOW()
FROM public.user_profiles p
JOIN auth.users u ON u.id = p.id
WHERE o.user_id = p.id
  AND p.fire_nepal_id = 'FN-2026-000240'
  AND o.notification_type = 'user_welcome'
  AND o.delivery_status IN ('pending', 'failed')
  AND u.email_confirmed_at IS NOT NULL
  AND (
    COALESCE(o.provider_message, '') IN (
      'awaiting_email_verification',
      'manual_release_after_verify_fn_2026_000240'
    )
    OR o.next_retry_at > NOW()
    OR o.resend_id IS NULL
  );

-- ---------------------------------------------------------------------------
-- 2) Confirm rows are pending and ready
-- ---------------------------------------------------------------------------
SELECT
  o.notification_type,
  o.delivery_status,
  o.provider_message,
  o.resend_id,
  o.attempt_count,
  o.next_retry_at,
  o.user_id
FROM public.admin_new_user_emails o
JOIN public.user_profiles p ON p.id = o.user_id
WHERE p.fire_nepal_id = 'FN-2026-000240'
ORDER BY o.notification_type;

-- ---------------------------------------------------------------------------
-- 3) Trigger immediate dispatch from Preview (NOT Production)
--    Replace <USER_UUID> with user_id from the SELECT above.
--    Replace <PREVIEW_ORIGIN> with the live PR Preview origin, e.g.
--    https://fire-nepal-git-cursor-admin-729006-raj-kumar-ghalan-s-projects.vercel.app
--
-- curl -sS -X POST '<PREVIEW_ORIGIN>/api/admin-notifications/new-user' \
--   -H 'content-type: application/json' \
--   -d '{"userId":"<USER_UUID>","reason":"email_verified"}'
--
-- Expected JSON (secrets never included):
--   ok: true
--   processExistingOnly: true
--   delivery.hasAdminTestEmail / hasWelcomeTestEmail: true on Preview
--   delivery.adminMode / welcomeMode: "test" on Preview (or "production" only on Production)
-- ---------------------------------------------------------------------------

-- ---------------------------------------------------------------------------
-- 4) Verify provider ACCEPTANCE (outbox) vs inbox DELIVERY (Resend dashboard)
-- ---------------------------------------------------------------------------
SELECT
  o.notification_type,
  o.delivery_status,
  o.provider_message,
  o.resend_id,
  o.sent_at
FROM public.admin_new_user_emails o
JOIN public.user_profiles p ON p.id = o.user_id
WHERE p.fire_nepal_id = 'FN-2026-000240'
ORDER BY o.notification_type;

-- Acceptance criteria for this test ID:
--   delivery_status = 'sent'
--   resend_id NOT LIKE 'mock_%' and NOT NULL  → Resend API accepted the message
--   provider_message does NOT start with 'mock:'
--
-- Inbox delivery is a separate Resend event (delivered / bounced / complained).
-- Confirm in Resend dashboard for those resend_id values — outbox "sent" means
-- provider acceptance only, not mailbox delivery.
--
-- Preview must NOT write Production admin/member addresses. With test env vars set,
-- Preview sends only to ADMIN_NOTIFICATION_TEST_EMAIL / USER_WELCOME_TEST_EMAIL.
-- =============================================================================
