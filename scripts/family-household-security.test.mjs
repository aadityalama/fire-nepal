#!/usr/bin/env node
/**
 * Isolated PostgreSQL security tests for family household migration.
 * Uses local disposable DB — no production credentials, no real email.
 *
 * Requires: local Postgres with DB family_security_test (see script header setup).
 * Run: node scripts/family-household-security.test.mjs
 */
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import pg from "pg";
import { createHash, randomUUID } from "node:crypto";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dbUrl =
  process.env.FAMILY_SECURITY_TEST_DATABASE_URL ||
  "postgresql://family_test:family_test@127.0.0.1:5432/family_security_test";

const A = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"; // Elite owner
const B = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"; // Invited member
const C = "cccccccc-cccc-cccc-cccc-cccccccccccc"; // Unauthorized
const D = "dddddddd-dddd-dddd-dddd-dddddddddddd"; // Non-elite

function hashToken(raw) {
  return createHash("sha256").update(raw, "utf8").digest("hex");
}

async function asUser(client, userId, role = "authenticated") {
  await client.query("reset role");
  await client.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId || ""]);
  await client.query(`select set_config('request.jwt.claim.role', $1, true)`, [role]);
  if (role === "service_role") {
    await client.query("set local role service_role");
  } else if (role === "authenticated") {
    await client.query("set local role authenticated");
  } else if (role === "anon") {
    await client.query("set local role anon");
  }
}

/** Run a query expected to fail without aborting the outer transaction. */
async function expectFail(client, fn, pattern) {
  await client.query("savepoint sp_expect_fail");
  try {
    await fn();
    await client.query("rollback to savepoint sp_expect_fail");
    throw new Error("Expected query to fail but it succeeded");
  } catch (e) {
    await client.query("rollback to savepoint sp_expect_fail");
    if (e instanceof Error && e.message === "Expected query to fail but it succeeded") throw e;
    assert.match(String(e.message || e), pattern);
  }
}

async function resetDb(client) {
  await client.query("reset role");
  await client.query("drop schema if exists public cascade");
  await client.query("drop schema if exists auth cascade");
  await client.query("create schema public");
  await client.query("grant usage on schema public to public");
  await client.query("grant create on schema public to family_test");
  // recreate stubs + migration
  const harness = fs.readFileSync(path.join(root, "scripts/family-household-security-harness.sql"), "utf8");
  const accessFlagsEnsure = fs.readFileSync(
    path.join(root, "supabase/migrations/20261128105000_user_profiles_membership_access_flags_ensure.sql"),
    "utf8",
  );
  const membershipProtect = fs.readFileSync(
    path.join(root, "supabase/migrations/20261128110000_user_profiles_membership_write_protect.sql"),
    "utf8",
  );
  const migration = fs.readFileSync(
    path.join(root, "supabase/migrations/20261128120000_family_household_reminders.sql"),
    "utf8",
  );
  await client.query(harness);
  await client.query(accessFlagsEnsure);
  await client.query(membershipProtect);
  await client.query(migration);

  // Seed as service_role: fail-closed protect trusts service_role JWT, not the
  // disposable family_test login role. Must run inside a transaction for set local.
  await client.query("begin");
  let seedOk = false;
  try {
    await client.query(`select set_config('request.jwt.claim.role', 'service_role', true)`);
    await client.query(`select set_config('request.jwt.claim.sub', '', true)`);
    await client.query("set local role service_role");

    await client.query(
      `insert into auth.users (id, email, email_confirmed_at) values
        ($1, 'owner-elite@example.com', now()),
        ($2, 'member@example.com', now()),
        ($3, 'stranger@example.com', now()),
        ($4, 'free-user@example.com', now())`,
      [A, B, C, D],
    );
    await client.query(
      `insert into public.user_profiles (id, membership_plan, membership_expiry) values
        ($1, 'elite', null),
        ($2, 'free', null),
        ($3, 'premium', null),
        ($4, 'free', null)`,
      [A, B, C, D],
    );
    await client.query(
      `insert into public.profiles (id, plan_type) values
        ($1, 'elite'),
        ($2, 'free'),
        ($3, 'premium'),
        ($4, 'free')`,
      [A, B, C, D],
    );
    await client.query(
      `insert into public.scheduled_reminders (id, user_id, title, amount, due_date, email)
       values ('11111111-1111-1111-1111-111111111111', $1, 'Rent', 25000, current_date + 3, 'owner-elite@example.com')`,
      [A],
    );
    await client.query(
      `insert into public.scheduled_reminders (id, user_id, title, amount, due_date, email, shared_with_family)
       values ('22222222-2222-2222-2222-222222222222', $1, 'Private only', 1000, current_date + 5, 'owner-elite@example.com', true)`,
      [A],
    );
    seedOk = true;
  } finally {
    await client.query(seedOk ? "commit" : "rollback");
    await client.query("reset role");
  }
  if (!seedOk) throw new Error("security harness seed failed");
}

let householdId = null;

const client = new pg.Client({ connectionString: dbUrl });
await client.connect();

test("reset and apply hardened migration in isolated DB", async () => {
  await resetDb(client);
  const { rows } = await client.query(
    `select table_name from information_schema.tables
     where table_schema='public' and table_name like 'family_%'
     order by 1`,
  );
  assert.equal(rows.length, 7);
});

test("Account D non-Elite cannot create household via RPC", async () => {
  await client.query("begin");
  try {
    await asUser(client, D);
    await assert.rejects(
      () => client.query(`select public.create_family_household('Nope')`),
      /Elite membership required/i,
    );
  } finally {
    await client.query("rollback");
  }
});

test("Account A Elite creates household; direct member self-insert blocked", async () => {
  await client.query("begin");
  try {
    await asUser(client, A);
    const { rows } = await client.query(`select * from public.create_family_household('Lama Family')`);
    assert.equal(rows[0].owner_user_id, A);
    const hid = rows[0].id;

    // Unauthorized self-enrollment insert must fail (no INSERT grant / trigger)
    await asUser(client, C);
    await expectFail(
      client,
      () =>
        client.query(
          `insert into public.family_household_members (household_id, user_id, role)
           values ($1, $2, 'member')`,
          [hid, C],
        ),
      /permission denied|not allowed|42501/i,
    );

    // Privilege escalation update blocked
    await asUser(client, A);
    const mem = await client.query(
      `select id from public.family_household_members where household_id=$1 and user_id=$2`,
      [hid, A],
    );
    await expectFail(
      client,
      () =>
        client.query(`update public.family_household_members set role='member' where id=$1`, [
          mem.rows[0].id,
        ]),
      /permission denied|not directly updatable|42501/i,
    );

    householdId = hid;
  } finally {
    // keep data — commit this setup
    await client.query("commit");
  }
});

test("Invitation accept validates email/token; replay blocked; stranger blocked", async () => {
  const hid = householdId;
  assert.ok(hid, "household from prior test");

  const raw = randomUUID() + randomUUID();
  const tokenHash = hashToken(raw);

  try {
    // service_role creates invite (trusted server workflow)
    await client.query("begin");
    await asUser(client, A, "service_role");
    await client.query(
      `insert into public.family_household_invitations
        (household_id, email, invited_by, token_hash, status, expires_at)
       values ($1, 'member@example.com', $2, $3, 'pending', now() + interval '1 day')`,
      [hid, A, tokenHash],
    );
    await client.query("commit");

    // Wrong account C cannot accept
    await client.query("begin");
    await asUser(client, C);
    await expectFail(
      client,
      () => client.query(`select public.accept_family_household_invitation($1)`, [tokenHash]),
      /invited email|42501|not found/i,
    );
    await client.query("rollback");

    // B accepts successfully
    await client.query("begin");
    await asUser(client, B);
    const { rows } = await client.query(`select public.accept_family_household_invitation($1) as hid`, [
      tokenHash,
    ]);
    assert.equal(rows[0].hid.ok, true);
    assert.equal(rows[0].hid.householdId, hid);
    await client.query("commit");

    // Replay blocked
    await client.query("begin");
    await asUser(client, B);
    await expectFail(
      client,
      () => client.query(`select public.accept_family_household_invitation($1)`, [tokenHash]),
      /not found|already|Invitation is/i,
    );
    await client.query("rollback");

    // token_hash not readable by authenticated
    await client.query("begin");
    await asUser(client, A);
    await expectFail(
      client,
      () => client.query(`select token_hash from public.family_household_invitations limit 1`),
      /permission denied|column/i,
    );
    await client.query("rollback");
  } catch (e) {
    await client.query("rollback").catch(() => {});
    throw e;
  }
});

test("Elite bypass via direct household insert is denied for authenticated", async () => {
  await client.query("begin");
  try {
    await asUser(client, D);
    await expectFail(
      client,
      () =>
        client.query(
          `insert into public.family_households (name, owner_user_id) values ('Hack', $1)`,
          [D],
        ),
      /permission denied/i,
    );
  } finally {
    await client.query("rollback");
  }
});

test("Sharing: only explicit shares visible; revoked hidden; identity immutable", async () => {
  const hid = householdId;
  assert.ok(hid);

  // Owner shares one reminder via service_role (server workflow)
  await client.query("begin");
  await asUser(client, A, "service_role");
  const shareIns = await client.query(
    `insert into public.family_reminder_shares (reminder_id, household_id, shared_by)
     values ('11111111-1111-1111-1111-111111111111', $1, $2)
     returning id`,
    [hid, A],
  );
  const shareId = shareIns.rows[0].id;
  await client.query("commit");

  // Member B can see active share
  await client.query("begin");
  await asUser(client, B);
  const visible = await client.query(
    `select id from public.family_reminder_shares where household_id=$1`,
    [hid],
  );
  assert.equal(visible.rows.length, 1);

  // Private reminder with shared_with_family=true but NO share row — not visible as share
  const privateShares = await client.query(
    `select s.id from public.family_reminder_shares s
     where s.reminder_id='22222222-2222-2222-2222-222222222222'`,
  );
  assert.equal(privateShares.rows.length, 0);
  await client.query("rollback");

  // Stranger C sees nothing
  await client.query("begin");
  await asUser(client, C);
  const none = await client.query(`select id from public.family_reminder_shares`);
  assert.equal(none.rows.length, 0);
  await client.query("rollback");

  // Revoke share
  await client.query("begin");
  await asUser(client, A, "service_role");
  await client.query(`update public.family_reminder_shares set revoked_at=now() where id=$1`, [shareId]);
  await client.query("commit");

  await client.query("begin");
  await asUser(client, B);
  const afterRevoke = await client.query(
    `select id from public.family_reminder_shares where household_id=$1`,
    [hid],
  );
  assert.equal(afterRevoke.rows.length, 0);
  await client.query("rollback");

  // Identity mutation blocked even for service_role trigger... service_role bypasses privilege trigger via auth.role
  // but protect_identity trigger still fires for reminder_id changes
  await client.query("begin");
  await asUser(client, A, "service_role");
  // re-share then attempt identity change
  await client.query(
    `update public.family_reminder_shares set revoked_at=null where id=$1`,
    [shareId],
  );
  await assert.rejects(
    () =>
      client.query(
        `update public.family_reminder_shares
         set reminder_id='22222222-2222-2222-2222-222222222222' where id=$1`,
        [shareId],
      ),
    /immutable/i,
  );
  await client.query("rollback");
});

test("Notifications: recipient mark-read only; cannot alter title/body via RPC", async () => {
  const hid = householdId;
  assert.ok(hid);

  await client.query("begin");
  await asUser(client, A, "service_role");
  const n = await client.query(
    `insert into public.family_notifications
      (household_id, recipient_user_id, actor_user_id, kind, title, body)
     values ($1, $2, $3, 'invite', 'Hello', 'Body')
     returning id`,
    [hid, B, A],
  );
  const nid = n.rows[0].id;
  await client.query("commit");

  // Direct update denied for authenticated
  await client.query("begin");
  await asUser(client, B);
  await expectFail(
    client,
    () => client.query(`update public.family_notifications set title='Hacked' where id=$1`, [nid]),
    /permission denied/i,
  );
  // Mark read via RPC works
  await client.query(`select public.mark_family_notification_read($1)`, [nid]);
  const check = await client.query(`select read_at, title from public.family_notifications where id=$1`, [nid]);
  assert.ok(check.rows[0].read_at);
  assert.equal(check.rows[0].title, "Hello");
  await client.query("commit");

  // Stranger cannot mark read
  await client.query("begin");
  await asUser(client, C);
  await assert.rejects(
    () => client.query(`select public.mark_family_notification_read($1)`, [nid]),
    /not found|P0002/i,
  );
  await client.query("rollback");
});

test("Removed member cannot reactivate self; enumeration helper blocked", async () => {
  const hid = householdId;
  assert.ok(hid);

  await client.query("begin");
  await asUser(client, B);
  await client.query(`select public.leave_family_household($1)`, [hid]);
  await client.query("commit");

  await client.query("begin");
  await asUser(client, B);
  await expectFail(
    client,
    () =>
      client.query(
        `update public.family_household_members set status='active', removed_at=null
         where household_id=$1 and user_id=$2`,
        [hid, B],
      ),
    /permission denied|not directly updatable/i,
  );
  // Cannot probe other user's membership via helper
  const probe = await client.query(
    `select public.is_active_family_household_member($1, $2) as ok`,
    [hid, A],
  );
  assert.equal(probe.rows[0].ok, false);
  await client.query("rollback");
});

test("Permission matrix smoke: anon has no table access", async () => {
  await client.query("begin");
  try {
    await asUser(client, C, "anon");
    await expectFail(
      client,
      () => client.query(`select * from public.family_households`),
      /permission denied/i,
    );
  } finally {
    await client.query("rollback");
  }
});

test("Authenticated users cannot self-grant Elite via user_profiles or profiles", async () => {
  await client.query("begin");
  try {
    await asUser(client, D);
    await expectFail(
      client,
      () =>
        client.query(`update public.user_profiles set membership_plan='elite' where id=$1`, [D]),
      /not user-writable|42501/i,
    );
    await expectFail(
      client,
      () =>
        client.query(
          `update public.user_profiles set membership_expiry=now() + interval '1 year' where id=$1`,
          [D],
        ),
      /not user-writable|42501/i,
    );
    await expectFail(
      client,
      () => client.query(`update public.profiles set plan_type='elite' where id=$1`, [D]),
      /not user-writable|42501/i,
    );
    // service_role admin write still allowed
    await asUser(client, D, "service_role");
    await client.query(`update public.user_profiles set membership_plan='elite' where id=$1`, [D]);
    const check = await client.query(`select membership_plan from public.user_profiles where id=$1`, [D]);
    assert.equal(check.rows[0].membership_plan, "elite");
    await client.query(`update public.user_profiles set membership_plan='free' where id=$1`, [D]);
  } finally {
    await client.query("rollback");
  }
});

test("GUC membership_write bypass is not activatable by authenticated RPC/SQL helpers", async () => {
  await client.query("begin");
  try {
    await asUser(client, D);
    // Direct GUC set must not allow entitlement writes for authenticated sessions.
    await client.query(`select set_config('fire_nepal.membership_write', '1', true)`);
    await expectFail(
      client,
      () =>
        client.query(`update public.user_profiles set membership_plan='elite' where id=$1`, [D]),
      /not user-writable|42501/i,
    );
    // Sync helper must not be executable by authenticated (would set bypass GUC).
    await expectFail(
      client,
      () => client.query(`select public.sync_user_profiles_membership_from_profiles()`),
      /permission denied|does not exist|function.*does not exist|42501/i,
    );
  } finally {
    await client.query("rollback");
  }
});

test("claim_family_ping_batch enforces idempotency and cooldown atomically", async () => {
  const hid = householdId;
  assert.ok(hid);
  // Re-accept B if left removed earlier
  await client.query("begin");
  await asUser(client, A, "service_role");
  await client.query(`select set_config('fire_nepal.family_member_write', '1', true)`);
  await client.query(
    `insert into public.family_household_members (household_id, user_id, role, status)
     values ($1, $2, 'member', 'active')
     on conflict (household_id, user_id) do update
       set status='active', removed_at=null`,
    [hid, B],
  );
  await client.query("commit");

  const key = `idem-${Date.now()}`;
  await client.query("begin");
  await asUser(client, A, "service_role");
  const first = await client.query(
    `select public.claim_family_ping_batch($1, $2, $3) as claim`,
    [hid, A, key],
  );
  assert.equal(first.rows[0].claim.status, "claimed");
  const second = await client.query(
    `select public.claim_family_ping_batch($1, $2, $3) as claim`,
    [hid, A, key],
  );
  assert.equal(second.rows[0].claim.status, "in_progress");
  await client.query(
    `update public.family_ping_batches set status='completed' where idempotency_key=$1`,
    [key],
  );
  const third = await client.query(
    `select public.claim_family_ping_batch($1, $2, $3) as claim`,
    [hid, A, key],
  );
  assert.equal(third.rows[0].claim.status, "duplicate");
  const limited = await client.query(
    `select public.claim_family_ping_batch($1, $2, $3) as claim`,
    [hid, A, `${key}-next`],
  );
  assert.equal(limited.rows[0].claim.status, "rate_limited");
  await client.query("commit");
});

test.after(async () => {
  await client.end();
});
