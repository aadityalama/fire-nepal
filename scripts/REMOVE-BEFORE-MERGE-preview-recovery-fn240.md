# REMOVE BEFORE PRODUCTION MERGE (PR #125)

Temporary Preview-only recovery surface for **FN-2026-000240**.

Delete all of these before merging to Production:

- `app/preview-recovery/fn-2026-000240/page.tsx`
- `app/api/preview-recovery/fn-2026-000240/route.ts`
- `src/lib/admin-new-user-email/preview-recovery-fn240.ts`
- this file: `scripts/REMOVE-BEFORE-MERGE-preview-recovery-fn240.md`

Hard constraints of the temporary page:

- Disabled when `VERCEL_ENV=production`
- Requires signed-in user UUID `53799b01-c0c7-42ea-b6bb-d70ee5afa7d6`
- Requires profile FIRE Nepal ID `FN-2026-000240`
- Applies cron hold before dispatch so Production cron cannot race pending welcome
- Sends only to Preview test inboxes (`*_TEST_EMAIL`)
