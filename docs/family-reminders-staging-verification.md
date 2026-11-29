# Smart Family Reminders — staging verification (manual)

**Product policy (confirmed)**  
- Personal Smart Reminders: all tiers  
- Create/manage Family Household: **Elite owner only**  
- Invited members: join + explicitly shared reminders **without** Elite  
- Existing member permissions + privacy restrictions preserved  

**Do not** apply these migrations to production until staging passes and you explicitly approve.

## Migration order (final)

1. `supabase/migrations/20261128105000_user_profiles_membership_access_flags_ensure.sql`  
2. `supabase/migrations/20261128110000_user_profiles_membership_write_protect.sql`  
3. `supabase/migrations/20261128120000_family_household_reminders.sql`  

Operator pack: `docs/sql/00_…`, `01_…`, `02_…` (see `docs/family-reminders-production-preflight.md`).

## Your next manual action (exact steps)

**Preferred (no second cloud project):** isolated local Supabase — see `docs/family-reminders-local-integration.md`  
(`scripts/family-local-stack-up.sh` + `npm run test:family-local-integration`). Local Auth/PostgREST/RLS suite already **11/11 PASS** in the agent environment.

### A. Optional cloud staging Supabase (only if you want a hosted staging project)

1. Open [Supabase Dashboard](https://supabase.com/dashboard) → **New project** (name e.g. `fire-nepal-family-staging`).  
2. Wait until the project is healthy.  
3. **Project Settings → API**: copy Project URL + `anon` key + `service_role` key.  
4. **Project Settings → Database**: copy URI (as `SUPABASE_DB_URL`) if you prefer CLI apply.  
5. Confirm this project ref is **not** `mnxxcewvgnohsavojdzu` (production).

### B. Apply both SQL files (staging only)

1. Staging project → **SQL Editor → New query**.  
2. Paste **entire** file `01_20261128110000_user_profiles_membership_write_protect.sql` → **Run**.  
3. New query → paste **entire** file `02_20261128120000_family_household_reminders.sql` → **Run**.  
4. Verify:

```sql
select table_name from information_schema.tables
where table_schema='public' and table_name like 'family_%'
order by 1;
-- expect 7 rows

select tgname from pg_trigger
where tgrelid = 'public.user_profiles'::regclass
  and tgname = 'user_profiles_protect_membership_columns';
```

### C. Seed four test accounts (Auth → Users)

| Account | Email (example) | Membership |
| --- | --- | --- |
| A Elite owner | `family-a-elite@staging.test` | Set `user_profiles.membership_plan='elite'` via **service role** / SQL as postgres |
| B Invited member | `family-b-member@staging.test` | `free` |
| C Stranger | `family-c-stranger@staging.test` | `free` |
| D Non-Elite | `family-d-free@staging.test` | `free` or `premium` |

Grant Elite for A only with service role (SQL Editor as postgres is fine on staging):

```sql
update public.user_profiles
set membership_plan = 'elite', membership_expiry = null,
    membership_suspended_at = null, membership_archived_at = null
where id = '<USER_A_UUID>';
```

### D. Point a Preview / local app at staging (not production)

Set **Preview** or local `.env.local` (staging values only):

- `NEXT_PUBLIC_SUPABASE_URL`  
- `NEXT_PUBLIC_SUPABASE_ANON_KEY`  
- `SUPABASE_SERVICE_ROLE_KEY` (server only)  
- `RESEND_API_KEY` (optional; use Resend test mode / your own inbox)  
- `FAMILY_REMINDERS_REQUIRE_ELITE=true`  

Redeploy Preview or run `npm run dev`.

### E. Manual multi-account checklist

1. **D**: Create Family Household → must fail (Elite required).  
2. **A**: Create Family Household → success.  
3. **A**: Invite **B** by email → invite email (or copy accept link if Resend skipped).  
4. **B**: Accept invite → member of household.  
5. **A**: Create personal reminder → Share to household (explicit).  
6. **B**: Sees shared reminder; **C** does not.  
7. **A**: Notify Family Members → in-app notification for **B**; email only to controlled recipients.  
8. **B** (if permitted): Mark Paid on shared reminder.  
9. **A**: Remove **B** → **B** loses shared access.  
10. **A**: Revoke share → no cross-account access via `shared_with_family` alone.  
11. Personal reminders still work for **D** (non-Elite).

### F. After staging passes

Reply with approval to apply the **same two files** to production project `mnxxcewvgnohsavojdzu`, then merge PR **#111**. Until then keep #111 open.

## Safe rollback (staging or production)

Does **not** delete `auth.users`, `user_profiles` rows, or expose membership fields:

```sql
begin;
-- Family feature only
drop function if exists public.claim_family_ping_batch(uuid, uuid, text, integer, integer);
drop function if exists public.mark_family_notification_read(uuid);
drop function if exists public.leave_family_household(uuid);
drop function if exists public.accept_family_household_invitation(text);
drop function if exists public.create_family_household(text);
drop function if exists public.is_family_household_owner(uuid, uuid);
drop function if exists public.is_active_family_household_member(uuid, uuid);
drop function if exists public.user_has_active_elite_entitlement(uuid);
drop function if exists public.family_reminder_shares_protect_identity() cascade;
drop function if exists public.family_household_members_protect_privileges() cascade;
drop table if exists public.family_ping_batches cascade;
drop table if exists public.family_notification_deliveries cascade;
drop table if exists public.family_notifications cascade;
drop table if exists public.family_reminder_shares cascade;
drop table if exists public.family_household_invitations cascade;
drop table if exists public.family_household_members cascade;
drop table if exists public.family_households cascade;
commit;
notify pgrst, 'reload schema';
```

Optional: drop membership **protect triggers only** (does not delete user data; restores prior self-write risk — avoid on production unless necessary):

```sql
drop trigger if exists user_profiles_protect_membership_columns on public.user_profiles;
drop trigger if exists profiles_protect_plan_columns on public.profiles;
```
