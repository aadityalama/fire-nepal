# Family household — database permission matrix

Applies to migration `20261128120000_family_household_reminders.sql` (security-hardened).

## Role × table privileges

| Table | PUBLIC | anon | authenticated | service_role |
| --- | --- | --- | --- | --- |
| `family_households` | none | none | SELECT (+ RLS) | ALL |
| `family_household_members` | none | none | SELECT (+ RLS) | ALL |
| `family_household_invitations` | none | none | SELECT cols except `token_hash` (+ RLS) | ALL |
| `family_reminder_shares` | none | none | SELECT (+ RLS; revoked rows hidden from peers) | ALL |
| `family_notifications` | none | none | SELECT own (+ RLS); no UPDATE | ALL |
| `family_notification_deliveries` | none | none | SELECT own via parent (+ RLS) | ALL |
| `family_ping_batches` | none | none | SELECT (+ RLS) | ALL |

Authenticated **INSERT / UPDATE / DELETE / TRUNCATE / REFERENCES / TRIGGER** are revoked on all seven tables.

## RPCs (EXECUTE)

| Function | authenticated | service_role | Notes |
| --- | --- | --- | --- |
| `create_family_household(name)` | yes | yes | Enforces active Elite on `user_profiles`; atomic owner membership |
| `accept_family_household_invitation(token_hash)` | yes | no | FOR UPDATE; email/expiry/pending; single-use consume |
| `leave_family_household(id)` | yes | no | Self leave only; owners blocked |
| `mark_family_notification_read(id)` | yes | no | Sets `read_at` only |
| `is_active_family_household_member(h,u)` | yes | yes | Authenticated may only probe `u = auth.uid()` |
| `user_has_active_elite_entitlement(u)` | yes | yes | Authenticated may only probe self |
| `is_family_household_owner(h,u)` | yes | yes | Authenticated may only probe self |
| `claim_family_ping_batch(household, actor, key)` | no | yes | Fixed 900s cooldown and 6/hour. No caller-supplied limits. |

## Trusted server workflows (service_role after API authz)

Invite create/revoke, member remove, reminder share/revoke, notify batch + notification insert/email delivery logging.

## Product Elite policy (subject to approval)

- Household **owners** require active Elite (`membership_plan = elite`, not suspended, archived, or expired). Null expiry on Elite stays active.
- Invited **members** do not require Elite.
- Personal Smart Reminders remain unrestricted.
- `fire_nepal.family_member_write` and `fire_nepal.membership_write` are not authorization.

## Owner Elite lapse

No household, member, invitation, share, reminder, or notification rows are deleted when the owner's Elite membership expires, is suspended, archived, or downgraded. The owner can no longer create a household, invite, share, or notify. Existing member flags stay as they are. Whether members should also lose access when the owner loses Elite is not changed here and needs project-owner approval.

## Notify claim

`claim_family_ping_batch` is service-role only. The API must verify the signed-in user, active membership, and `can_ping` (owners also need active Elite) before it calls the RPC. Cooldown and hourly limits are not client arguments. Idempotency is scoped to household and actor. Rate-limit denials do not insert rows.
