# Follow-up: financial / module cache isolation (HIGH PRIORITY)

**Out of scope for `fix/auth-session-recovery` auth PR.** Do not merge cache rewrites with the avatar/auth cookie fix.

## Problem

Several client caches use shared localStorage keys (not scoped by `userId`). On a shared browser, account B can briefly see or overwrite account A’s offline cache. Logout / account switch does not consistently isolate all modules. In-flight hydrates after switch can write the wrong user’s snapshot.

## Affected files / keys (confirmed)

| Module | Key / entry | File(s) |
|--------|-------------|---------|
| Smart Reminders | `fire_nepal_smart_reminders_v1` | `src/contexts/SmartRemindersContext.tsx` |
| Personal Expenses | `fire-nepal-personal-expenses-v1` | `src/lib/personal-expense-storage.ts` |
| Savings | `fire-nepal-savings-workspace-v1` | `src/lib/savings/savings-storage.ts` |
| Insurance | insurance cache helpers | `src/lib/insurance/insurance-storage.ts` |
| Group Expenses | group expense storage | `src/lib/group-expenses/storage.ts` |
| FIRE Lending | `fire-nepal.fire-lending.v1` | `src/lib/fire-lending/storage.ts` |
| Cashflow | partially user-scoped | `src/components/cashflow/cashflow-storage.ts`, `src/lib/finance/hydrate-authenticated-finance-cache.ts` |
| Auth hydrate trigger | runs on `user.id` | `src/contexts/ProductAuthContext.tsx` |

## Proposed architecture (separate PR)

1. **Namespace every offline cache key** as `…:v1:${userId}` (or clear+rewrite on user change).
2. **On logout / user switch**: cancel in-flight hydrates (AbortController), clear previous user caches, then hydrate the new user.
3. **Guard writers** with “activeUserId” so late responses cannot commit after switch.
4. **Keep Supabase as SoT** for authenticated users; localStorage remains a disposable cache only.
5. Regression tests: A→B switch, logout, overlapping hydrate, empty cloud snapshot.

## Non-goals in that PR

- No financial calculation changes.
- No membership permission changes.
- No production data deletion.
