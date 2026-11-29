#!/usr/bin/env node
/**
 * Isolated local Supabase Auth + PostgREST + RLS integration tests.
 * Requires local stack (see docs/family-reminders-local-integration.md).
 * NEVER uses production project mnxxcewvgnohsavojdzu.
 *
 * Run: node --test scripts/family-local-integration.test.mjs
 */
import assert from "node:assert/strict";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import net from "node:net";
import test from "node:test";
import { createClient } from "@supabase/supabase-js";

const URL = process.env.FAMILY_LOCAL_SUPABASE_URL || "http://127.0.0.1:54321";
const ANON =
  process.env.FAMILY_LOCAL_ANON_KEY ||
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6ImFub24iLCJleHAiOjE5ODM4MTI5OTZ9.CRXP1A7WOeoJeXxjNni43kdQwgnWNReilDMblYTn_I0";
const SERVICE =
  process.env.FAMILY_LOCAL_SERVICE_ROLE_KEY ||
  "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZS1kZW1vIiwicm9sZSI6InNlcnZpY2Vfcm9sZSIsImV4cCI6MTk4MzgxMjk5Nn0.EGIM96RAZx35lJzdJsyH-qQwv8Hdp7fsn3W0YpN81IU";

const PROD_REF = "mnxxcewvgnohsavojdzu";
assert.ok(!URL.includes(PROD_REF), "Refusing to run against production Supabase");

const PASS = "LocalTest-Passw0rd!";
const accounts = {
  A: { email: `family-a-elite+${Date.now()}@staging.test`, label: "Elite owner" },
  B: { email: `family-b-member+${Date.now()}@staging.test`, label: "Invited member" },
  C: { email: `family-c-stranger+${Date.now()}@staging.test`, label: "Unauthorized stranger" },
  D: { email: `family-d-free+${Date.now()}@staging.test`, label: "Non-Elite user" },
};

function hashInviteToken(raw) {
  return createHash("sha256").update(raw.trim(), "utf8").digest("hex");
}
function generateInviteToken() {
  const raw = randomBytes(32).toString("base64url");
  return { raw, hash: hashInviteToken(raw) };
}

function anon() {
  return createClient(URL, ANON, { auth: { persistSession: false, autoRefreshToken: false } });
}
function service() {
  return createClient(URL, SERVICE, { auth: { persistSession: false, autoRefreshToken: false } });
}

async function signup(email) {
  const sb = anon();
  const { data, error } = await sb.auth.signUp({ email, password: PASS });
  if (error) throw error;
  assert.ok(data.user?.id, "signup user id");
  assert.ok(data.session?.access_token, "signup session (autoconfirm)");
  return { sb, user: data.user, session: data.session };
}

async function authed(email) {
  const sb = anon();
  const { data, error } = await sb.auth.signInWithPassword({ email, password: PASS });
  if (error) throw error;
  return { sb, user: data.user, session: data.session };
}

async function setElite(userId) {
  const admin = service();
  const { error } = await admin
    .from("user_profiles")
    .update({
      membership_plan: "elite",
      membership_expiry: null,
      membership_suspended_at: null,
      membership_archived_at: null,
    })
    .eq("id", userId);
  if (error) throw error;
}

async function mailpitMessages() {
  const res = await fetch("http://127.0.0.1:54324/api/v1/messages");
  if (!res.ok) return { total: 0, messages: [] };
  return res.json();
}

/** Controlled SMTP to local Mailpit only (127.0.0.1:1025). */
function sendLocalTestEmail({ to, subject, text }) {
  return new Promise((resolve, reject) => {
    const socket = net.createConnection({ host: "127.0.0.1", port: 1025 }, () => {
      const lines = [
        "EHLO localhost",
        "MAIL FROM:<admin@example.com>",
        `RCPT TO:<${to}>`,
        "DATA",
        `From: FamilyLocal <admin@example.com>`,
        `To: ${to}`,
        `Subject: ${subject}`,
        "MIME-Version: 1.0",
        "Content-Type: text/plain; charset=utf-8",
        "",
        text,
        ".",
        "QUIT",
      ];
      socket.write(lines.join("\r\n") + "\r\n");
    });
    let buf = "";
    socket.on("data", (d) => {
      buf += d.toString("utf8");
      if (buf.includes("221") || buf.includes("250 Bye")) {
        socket.end();
        resolve(buf);
      }
    });
    socket.on("error", reject);
    socket.setTimeout(5000, () => {
      socket.destroy();
      reject(new Error("SMTP timeout"));
    });
  });
}

const ctx = {};

test("0) gateway health rejects production URL", async () => {
  const health = await fetch(`${URL}/health`);
  assert.equal(health.status, 200);
  const body = await health.json();
  assert.equal(body.ok, true);
});

test("1) signup + profile bootstrap for A/B/C/D", async () => {
  for (const key of ["A", "B", "C", "D"]) {
    const r = await signup(accounts[key].email);
    ctx[key] = r;
  }
  // profiles auto-created by trigger
  const admin = service();
  for (const key of ["A", "B", "C", "D"]) {
    const { data, error } = await admin.from("user_profiles").select("*").eq("id", ctx[key].user.id).single();
    assert.ifError(error);
    assert.equal(data.membership_plan, "free");
  }
  await setElite(ctx.A.user.id);
  const { data: elite } = await admin.from("user_profiles").select("membership_plan").eq("id", ctx.A.user.id).single();
  assert.equal(elite.membership_plan, "elite");
});

test("2) authenticated cannot self-grant Elite via PostgREST", async () => {
  const { sb } = await authed(accounts.D.email);
  const { error } = await sb.from("user_profiles").update({ membership_plan: "elite" }).eq("id", ctx.D.user.id);
  assert.ok(error, "expected membership write to fail");
  assert.match(error.message || "", /not user-writable|42501|membership/i);
});

test("3) D (non-Elite) cannot create household; personal reminder still works", async () => {
  const { sb, user } = await authed(accounts.D.email);
  const { error: hhErr } = await sb.rpc("create_family_household", { p_name: "Should Fail" });
  assert.ok(hhErr);
  assert.match(hhErr.message || "", /Elite membership required/i);

  const { data: rem, error } = await sb
    .from("scheduled_reminders")
    .insert({
      user_id: user.id,
      title: "D personal rent",
      amount: 1000,
      due_date: "2026-12-01",
      email: accounts.D.email,
    })
    .select("id")
    .single();
  assert.ifError(error);
  assert.ok(rem.id);
  ctx.dReminderId = rem.id;
});

test("4) A creates household; C cannot see it", async () => {
  const a = await authed(accounts.A.email);
  const { data, error } = await a.sb.rpc("create_family_household", { p_name: "Local Family HQ" });
  assert.ifError(error);
  assert.ok(data?.id);
  ctx.householdId = data.id;

  const c = await authed(accounts.C.email);
  const { data: leaked } = await c.sb.from("family_households").select("*").eq("id", ctx.householdId);
  assert.equal((leaked || []).length, 0);
});

test("5) invitation accept + controlled SMTP delivery", async () => {
  const { raw, hash } = generateInviteToken();
  ctx.inviteRaw = raw;
  const admin = service();
  const expiresAt = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
  const { data: invite, error } = await admin
    .from("family_household_invitations")
    .insert({
      household_id: ctx.householdId,
      email: accounts.B.email,
      invited_by: ctx.A.user.id,
      token_hash: hash,
      status: "pending",
      expires_at: expiresAt,
    })
    .select("id")
    .single();
  assert.ifError(error);
  ctx.inviteId = invite.id;

  // Controlled test email to Mailpit only (not Resend / not production)
  const acceptUrl = `http://127.0.0.1:3000/family/invite?token=${encodeURIComponent(raw)}`;
  await sendLocalTestEmail({
    to: accounts.B.email,
    subject: "FIRE Nepal family invite (local test)",
    text: `Accept: ${acceptUrl}`,
  });

  const beforeAccept = await mailpitMessages();
  assert.ok(beforeAccept.total >= 1, "Mailpit should hold controlled invite email");

  // Stranger C cannot accept B's invite
  const c = await authed(accounts.C.email);
  const { error: cAcceptErr } = await c.sb.rpc("accept_family_household_invitation", {
    p_token_hash: hash,
  });
  assert.ok(cAcceptErr);

  const b = await authed(accounts.B.email);
  const { data: hid, error: acceptErr } = await b.sb.rpc("accept_family_household_invitation", {
    p_token_hash: hashInviteToken(raw),
  });
  assert.ifError(acceptErr);
  const acceptedId = hid && typeof hid === "object" ? hid.householdId : hid;
  assert.equal(acceptedId, ctx.householdId);

  const { data: members } = await b.sb
    .from("family_household_members")
    .select("id,user_id,role,status")
    .eq("household_id", ctx.householdId)
    .eq("status", "active");
  const bMember = (members || []).find((m) => m.user_id === ctx.B.user.id);
  assert.ok(bMember);
  ctx.bMemberId = bMember.id;
});

test("6) share reminder; B sees it; C does not; Mark Paid", async () => {
  const a = await authed(accounts.A.email);
  const { data: rem, error: rErr } = await a.sb
    .from("scheduled_reminders")
    .insert({
      user_id: ctx.A.user.id,
      title: "Shared electricity",
      amount: 2500,
      due_date: "2026-12-05",
      email: accounts.A.email,
      repeat_frequency: "once",
    })
    .select("id")
    .single();
  assert.ifError(rErr);
  ctx.sharedReminderId = rem.id;

  const admin = service();
  const { data: share, error: sErr } = await admin
    .from("family_reminder_shares")
    .insert({
      reminder_id: rem.id,
      household_id: ctx.householdId,
      shared_by: ctx.A.user.id,
      can_edit: false,
      can_mark_paid: true,
      auto_notify_family: false,
    })
    .select("*")
    .single();
  assert.ifError(sErr);
  ctx.shareId = share.id;

  await a.sb.from("scheduled_reminders").update({ shared_with_family: true }).eq("id", rem.id);

  const b = await authed(accounts.B.email);
  const { data: sharesB } = await b.sb
    .from("family_reminder_shares")
    .select("*")
    .eq("household_id", ctx.householdId)
    .is("revoked_at", null);
  assert.equal((sharesB || []).length, 1);

  const { data: remB, error: remBErr } = await b.sb
    .from("scheduled_reminders")
    .select("id,title,is_completed")
    .eq("id", rem.id)
    .maybeSingle();
  assert.ifError(remBErr);
  assert.equal(remB?.title, "Shared electricity");

  const c = await authed(accounts.C.email);
  const { data: remC } = await c.sb.from("scheduled_reminders").select("id").eq("id", rem.id);
  assert.equal((remC || []).length, 0);
  const { data: sharesC } = await c.sb.from("family_reminder_shares").select("id").eq("id", share.id);
  assert.equal((sharesC || []).length, 0);

  // Mark Paid path (app uses service_role after membership/share permission checks)
  const { data: membership } = await b.sb
    .from("family_household_members")
    .select("*")
    .eq("id", ctx.bMemberId)
    .single();
  assert.equal(membership.can_mark_paid, true);
  assert.equal(share.can_mark_paid, true);

  const { error: paidErr } = await admin
    .from("scheduled_reminders")
    .update({ is_completed: true })
    .eq("id", rem.id);
  assert.ifError(paidErr);
  const { data: paid } = await admin.from("scheduled_reminders").select("is_completed").eq("id", rem.id).single();
  assert.equal(paid.is_completed, true);
});

test("7) cloud notification + claim_family_ping_batch + controlled email", async () => {
  // Create a fresh unpaid shared reminder for notify
  const a = await authed(accounts.A.email);
  const admin = service();
  const { data: rem } = await a.sb
    .from("scheduled_reminders")
    .insert({
      user_id: ctx.A.user.id,
      title: "Notify me bill",
      amount: 900,
      due_date: new Date().toISOString().slice(0, 10),
      email: accounts.A.email,
      repeat_frequency: "once",
      shared_with_family: true,
    })
    .select("id")
    .single();
  await admin.from("family_reminder_shares").insert({
    reminder_id: rem.id,
    household_id: ctx.householdId,
    shared_by: ctx.A.user.id,
    can_mark_paid: true,
  });

  const idem = `local-test-${randomUUID()}`;
  const { data: claim, error: claimErr } = await admin.rpc("claim_family_ping_batch", {
    p_household_id: ctx.householdId,
    p_actor_user_id: ctx.A.user.id,
    p_idempotency_key: idem,
  });
  assert.ifError(claimErr);
  assert.equal(claim?.status, "claimed");
  ctx.batchId = claim.batchId;

  const { data: notif, error: nErr } = await admin
    .from("family_notifications")
    .insert({
      household_id: ctx.householdId,
      recipient_user_id: ctx.B.user.id,
      actor_user_id: ctx.A.user.id,
      kind: "family_ping",
      title: "Family bill reminder",
      body: "Notify me bill is due",
      payload: { batch_id: ctx.batchId, reminder_id: rem.id },
    })
    .select("id")
    .single();
  assert.ifError(nErr);

  await admin.from("family_notification_deliveries").insert({
    notification_id: notif.id,
    channel: "email",
    status: "sent",
    provider_message_id: "local-mailpit",
  });

  await sendLocalTestEmail({
    to: accounts.B.email,
    subject: "FIRE Nepal family ping (local test)",
    text: "Notify me bill is due",
  });

  const b = await authed(accounts.B.email);
  const { data: notes } = await b.sb.from("family_notifications").select("id,title").eq("id", notif.id);
  assert.equal((notes || []).length, 1);

  const c = await authed(accounts.C.email);
  const { data: notesC } = await c.sb.from("family_notifications").select("id").eq("id", notif.id);
  assert.equal((notesC || []).length, 0);

  const mail = await mailpitMessages();
  assert.ok(mail.total >= 2, "Mailpit holds invite + ping emails");
});

test("8) member removal revokes shared access", async () => {
  const admin = service();
  const { error } = await admin
    .from("family_household_members")
    .update({ status: "removed", removed_at: new Date().toISOString() })
    .eq("id", ctx.bMemberId);
  assert.ifError(error);

  const b = await authed(accounts.B.email);
  const { data: shares } = await b.sb
    .from("family_reminder_shares")
    .select("id")
    .eq("household_id", ctx.householdId);
  assert.equal((shares || []).length, 0);

  const { data: rem } = await b.sb.from("scheduled_reminders").select("id").eq("id", ctx.sharedReminderId);
  assert.equal((rem || []).length, 0);
});

test("9) membership payment request + profile update regression smoke", async () => {
  const d = await authed(accounts.D.email);
  const { data: pay, error } = await d.sb
    .from("membership_payment_requests")
    .insert({ user_id: ctx.D.user.id, plan_type: "elite", status: "pending", amount_npr: 4999 })
    .select("id,status")
    .single();
  assert.ifError(error);
  assert.equal(pay.status, "pending");

  const { error: nameErr } = await d.sb.from("user_profiles").update({ full_name: "D Free User" }).eq("id", ctx.D.user.id);
  assert.ifError(nameErr);

  // Personal reminder still readable
  const { data: own } = await d.sb.from("scheduled_reminders").select("id").eq("id", ctx.dReminderId);
  assert.equal((own || []).length, 1);
});

test("10) report fixture summary", async () => {
  console.log(
    JSON.stringify(
      {
        url: URL,
        householdId: ctx.householdId,
        accounts: Object.fromEntries(
          Object.entries(accounts).map(([k, v]) => [k, { email: v.email, userId: ctx[k]?.user?.id }]),
        ),
        mailpit: "http://127.0.0.1:54324",
      },
      null,
      2,
    ),
  );
});
