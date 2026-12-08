# Subscription & Billing History

## Database audit (existing systems)

| Asset | Role | Reuse |
|---|---|---|
| `public.user_profiles` | Membership SOT (`membership_plan`, start, expiry, suspend/archive) | Yes — dashboard summary |
| `public.revenue_events` | Verified cash ledger | Yes — lifetime payment history + receipts |
| `public.membership_requests` | QR proof checkout pipeline (`pending`/`approved`/`rejected`) | Yes — pending/failed history |
| `public.subscriptions` | Current period mirror (not history) | Unchanged |
| Admin approve `/api/admin/membership-requests/[id]` | Writes membership + ledger (unique `membership_request_id`) | Extended with receipt metadata |
| Admin renew `/api/admin/members/[userId]` | Extends expiry; optional ledger amount | Extended; zero-amount stays non-paid |
| Admin `set_plan` | Complimentary plan changes | Unchanged — **no** revenue row |

No duplicate subscription/payment schema was introduced.

## Migration requirements (additive only — needs explicit production approval)

Canonical migration: `supabase/migrations/20261207160000_revenue_events_billing_receipt_columns.sql`  
Operator paste copy: `docs/sql/prod-billing-columns-migration.sql`

Adds nullable/defaulted columns on `revenue_events`:

- `receipt_number`, `currency`, `payment_status`, `purchase_type`
- `period_start`, `period_end`
- `original_amount_npr`, `discount_amount_npr`
- RLS `SELECT` own rows for `authenticated` (no insert/update/delete policies)
- Conservative historical backfill (production-applied): `event_type = 'membership_payment'` **and** `kind = 'subscription'` **and** `amount_npr > 0` **and** `payment_status IS NULL` → sets `payment_status = 'paid'` and generates `FN-RCP-*` receipts **only** for those rows
- RLS: authenticated `SELECT` own only + `GRANT SELECT` / no write grants; service-role admin writes unchanged
- Wrapped in `BEGIN`…`COMMIT` — any error rolls the whole script back; safe to re-run without duplicating constraints/policies

**Production migration for PR #126 has already been applied.** Do not re-apply unless repairing a non-prod environment.  
The app degrades gracefully if columns are missing (falls back to base ledger select + deterministic receipt ids).

### Operator sequence (Supabase SQL Editor)

One-file pack (all three sections, labeled): `docs/sql/prod-billing-columns-operator-pack.sql`  
One-click Copy UI (open in a browser): `docs/sql/prod-billing-columns-one-click-copy.html`

1. **Preflight (read-only):** `docs/sql/prod-billing-columns-preflight-readonly.sql`
2. **Atomic migration:** paste `docs/sql/prod-billing-columns-migration.sql` as **one** script (dev/staging only if needed).
3. **Post-verify (read-only):** `docs/sql/prod-billing-columns-post-verify-readonly.sql`  
   Expect verdict `PASS: billing columns migration verified`.

Preserves all existing `revenue_events`, `membership_requests`, and `user_profiles` rows.  
Does not mark unmatched approved requests as paid. Zero-amount adjustments stay non-paid.

## Feature surfaces

- Nav: profile dropdown **Subscription & Billing** (below Membership)
- Sidebar + hub account tools + Plans & Billing cross-links
- Page: `/dashboard/subscription-billing`
- API: `GET /api/membership/billing` (own history only)
- API: `GET /api/membership/billing/[id]/receipt` (own paid ledger PDF only)

## Security

- Session auth required
- Service-role reads always filtered by `user.id`
- Receipt download 404s for other users’ ledger ids / unpaid rows
- Users cannot mutate payment amounts/status
- No payment credentials exposed

## Historical payments policy

Only verified `revenue_events` and the user’s own `membership_requests` are shown.  
Missing period/discount fields are labeled unavailable — never invented from expiry dates alone.

### Unmatched approved requests

An `membership_requests` row with `status = approved` is **not** treated as Paid cash unless a
`revenue_events` row links via `membership_request_id` (or legacy `external_ref = membership_request:<id>`).

Unmatched approved rows display **Approved — Payment verification needed**, are excluded from
lifetime paid / successful payment counts, and never get a PDF receipt. Soft near-duplicate notes
(same plan/amount within 48h of a ledger row) are informational only — no auto-insert.
