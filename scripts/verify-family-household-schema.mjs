#!/usr/bin/env node
/**
 * Read-only verification that the seven family household tables exist.
 *
 * Requires NEXT_PUBLIC_SUPABASE_URL + SUPABASE_SERVICE_ROLE_KEY (e.g. .env.local).
 * Does not insert, update, delete, or apply migrations.
 */
import { createClient } from "@supabase/supabase-js";
import { loadDotEnvLocal } from "./load-dotenv-local.mjs";

loadDotEnvLocal();

const url = (process.env.NEXT_PUBLIC_SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").trim();

const REQUIRED_TABLES = [
  "family_households",
  "family_household_members",
  "family_household_invitations",
  "family_reminder_shares",
  "family_notifications",
  "family_notification_deliveries",
  "family_ping_batches",
];

if (!url || !serviceKey) {
  console.error("Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  console.error("Cannot verify remotely from this environment without credentials.");
  process.exit(1);
}

const host = url.replace(/^https?:\/\//, "");
console.log("\n--- family household schema verify (read-only) ---\n");
console.log(`Supabase host: ${host}`);

const admin = createClient(url, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false },
});

const results = [];
for (const table of REQUIRED_TABLES) {
  const { error } = await admin.from(table).select("*").limit(1);
  if (!error) {
    results.push({ table, ok: true });
    continue;
  }
  const msg = error.message || "";
  const missing =
    /does not exist|Could not find the table|schema cache|PGRST205|relation .* does not exist/i.test(msg);
  results.push({ table, ok: false, missing, error: msg });
}

const missing = results.filter((r) => !r.ok);
for (const r of results) {
  if (r.ok) console.log(`OK:   public.${r.table}`);
  else console.log(`FAIL: public.${r.table} — ${r.error}`);
}

if (missing.length) {
  console.error(
    `\nFAIL: ${missing.length}/${REQUIRED_TABLES.length} family tables unavailable. Apply migration 20261128120000_family_household_reminders.sql (see docs/family-household-migration-runbook.md).`,
  );
  process.exit(1);
}

// Privacy invariant: table exists but should not imply auto-shares of legacy reminders.
const { count, error: shareErr } = await admin
  .from("family_reminder_shares")
  .select("*", { count: "exact", head: true })
  .is("revoked_at", null);

if (shareErr) {
  console.error(`FAIL: could not count active shares: ${shareErr.message}`);
  process.exit(1);
}

console.log(`OK: active family_reminder_shares count = ${count ?? 0} (opt-in only; 0 expected right after migrate)`);
console.log(JSON.stringify({ ok: true, host, tables: REQUIRED_TABLES.length, activeShares: count ?? 0 }, null, 2));
