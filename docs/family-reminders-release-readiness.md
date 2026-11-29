# Family Reminders — release readiness

**Status:** Local integration **accepted**. Production preflight packaged for `mnxxcewvgnohsavojdzu`. **Not** production-applied. **Not** merged.  
See `docs/family-reminders-production-preflight.md` for the operator apply pack (awaiting explicit approval).

## PR merge order

| Order | PR | Branch | Head SHA | Base | State |
| --- | --- | --- | --- | --- | --- |
| 1 (done) | [#110](https://github.com/aadityalama/fire-nepal/pull/110) | `cursor/smart-reminder-edit-9de3` | `a4953e0` (merge) | `main` | **Merged** |
| 2 (next) | [#111](https://github.com/aadityalama/fire-nepal/pull/111) | `cursor/smart-family-reminders-9de3` | see branch tip | `main` | Open, mergeable, ahead of main |

No duplicate Family PR needed. Merge **#111 into main** only after migration approval + Preview verification.

## Migration files (apply in timestamp order)

1. `supabase/migrations/20261128110000_user_profiles_membership_write_protect.sql`  
   - Blocks authenticated self-writes to membership entitlement columns  
   - Blocks `profiles.plan_type` (and billing fields) self-writes  
2. `supabase/migrations/20261128120000_family_household_reminders.sql`  
   - Hardened family tables, RLS, RPCs, atomic notify claim  

**Applied environments:** none (production Preview still returns missing-table / schema unavailable).

## Staging plan (isolated — no production data)

1. Create a **separate** Supabase project (or keep using disposable local Postgres).  
2. Apply both migrations above in order.  
3. Seed four test users (Elite owner, invitee, stranger, non-Elite).  
4. Run `npm run test:family-household-security` against that DB (or equivalent SQL).  
5. Exercise Preview pointed at **staging** env vars only: create → invite → accept → share → notify (Resend test recipients) → mark paid → remove → revoke.  
6. Never run destructive multi-account attacks against production data.

## Deployment instructions (after explicit approval)

1. Confirm Vercel Preview/Production `NEXT_PUBLIC_SUPABASE_URL` project ref.  
2. SQL Editor → run `20261128110000_…write_protect.sql` then `20261128120000_…reminders.sql`.  
3. `npm run db:verify:family-household`  
4. Smoke Elite create + non-Elite denied + invite accept on Preview.  
5. Merge PR #111 when Preview checks pass.

## Rollback

- Prefer forward-fix.  
- Full rollback SQL (empty family data only): see `docs/family-household-migration-runbook.md`.  
- Membership protect rollback: drop triggers `user_profiles_protect_membership_columns` and `profiles_protect_plan_columns` (restores prior self-write risk — avoid unless necessary).

## Remaining blockers / risks

- Production SQL not applied (awaiting approval)  
- Live multi-account Preview E2E + controlled Resend not run on staging project  
- `service_role` remains powerful — must stay server-only (verified: no `NEXT_PUBLIC_*SERVICE_ROLE*`)  
- Elite product policy flag `FAMILY_REMINDERS_REQUIRE_ELITE` still subject to product confirmation  
