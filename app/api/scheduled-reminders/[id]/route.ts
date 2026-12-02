import { NextResponse } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import {
  dbRowToReminder,
  reminderPatchToUpdate,
  type CreateScheduledReminderBody,
  type ScheduledReminderDbRow,
} from "@/lib/scheduled-reminders/api-mapper";
import { ensureEmailNotifyRegistration } from "@/lib/scheduled-reminders/email-lifecycle";
import { nextDueAfterPaidYmd, patchAffectsReminderSchedule } from "@/lib/scheduled-reminders/schedule-logic";
import type { RepeatFrequency } from "@/lib/smart-reminders/types";
import { REMINDER_TYPES, REPEAT_FREQUENCIES } from "@/lib/smart-reminders/types";
import { formatScheduledRemindersDbError } from "@/lib/supabase/scheduled-reminders-db-error";

function bad(msg: string, status = 400) {
  return NextResponse.json({ ok: false, error: msg }, { status });
}

function isNotFoundDbError(err: { code?: string; message?: string } | null | undefined): boolean {
  if (!err) return false;
  if (err.code === "PGRST116") return true;
  return /0 rows|multiple \(or no\) rows/i.test(err.message ?? "");
}

export async function PATCH(request: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!isSupabaseConfigured()) return bad("Supabase is not configured", 503);
  const { id } = await Promise.resolve(ctx.params);
  if (!id) return bad("Missing id");

  let raw: unknown;
  try {
    raw = await request.json();
  } catch {
    return bad("Invalid JSON");
  }
  if (!raw || typeof raw !== "object") return bad("Invalid body");
  const o = raw as Record<string, unknown>;

  // Clients must not rewrite ownership, creation time, or paid completion via generic edit.
  if ("user_id" in o || "userId" in o || "created_at" in o || "createdAt" in o || "is_completed" in o || "isCompleted" in o) {
    return bad("Cannot change ownership, creation date, or paid status through edit", 400);
  }

  const patch: Partial<CreateScheduledReminderBody> & { emailEnabled?: boolean; isArchived?: boolean } = {};
  if (typeof o.title === "string") {
    const title = o.title.trim();
    if (!title) return bad("Title is required");
    patch.title = title;
  }
  if ("amountNpr" in o) {
    if (o.amountNpr == null || o.amountNpr === "") {
      patch.amountNpr = null;
    } else {
      const n = typeof o.amountNpr === "number" ? o.amountNpr : Number(o.amountNpr);
      if (!Number.isFinite(n) || n < 0) return bad("Invalid payment amount");
      patch.amountNpr = Math.round(n);
    }
  }
  if (typeof o.dueDate === "string") {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(o.dueDate)) return bad("Invalid due date");
    patch.dueDate = o.dueDate;
  }
  if (typeof o.dueTime === "string") patch.dueTime = o.dueTime;
  if (typeof o.timezone === "string") patch.timezone = o.timezone;
  if (typeof o.email === "string") {
    const email = o.email.trim().toLowerCase();
    if (!email.includes("@")) return bad("Invalid recipient email");
    patch.email = email;
  }
  if (typeof o.repeatFrequency === "string" && REPEAT_FREQUENCIES.includes(o.repeatFrequency as RepeatFrequency)) {
    patch.repeatFrequency = o.repeatFrequency as RepeatFrequency;
  }
  if (typeof o.notify7DaysBefore === "boolean") patch.notify7DaysBefore = o.notify7DaysBefore;
  if (typeof o.notify3DaysBefore === "boolean") patch.notify3DaysBefore = o.notify3DaysBefore;
  if (typeof o.notify1DayBefore === "boolean") patch.notify1DayBefore = o.notify1DayBefore;
  if (typeof o.notifyAtDueTime === "boolean") patch.notifyAtDueTime = o.notifyAtDueTime;
  if (typeof o.notifyOverdue === "boolean") patch.notifyOverdue = o.notifyOverdue;
  if (typeof o.reminderType === "string") {
    if (!REMINDER_TYPES.includes(o.reminderType as CreateScheduledReminderBody["reminderType"])) {
      return bad("Invalid category");
    }
    patch.reminderType = o.reminderType as CreateScheduledReminderBody["reminderType"];
  }
  if (typeof o.notes === "string" || o.notes === null) patch.notes = typeof o.notes === "string" ? o.notes : undefined;
  if (typeof o.sharedWithFamily === "boolean") patch.sharedWithFamily = o.sharedWithFamily;
  if (typeof o.emailEnabled === "boolean") patch.emailEnabled = o.emailEnabled;
  if (typeof o.isArchived === "boolean") patch.isArchived = o.isArchived;

  const markPaid = o.markPaid === true;
  const scheduleTouched = patchAffectsReminderSchedule(patch);

  try {
    const sb = await createServerSupabaseClient();
    const { data: u } = await sb.auth.getUser();
    if (!u.user) return bad("Unauthorized", 401);

    if (markPaid) {
      const { data: cur, error: curErr } = await sb
        .from("scheduled_reminders")
        .select("*")
        .eq("id", id)
        .eq("user_id", u.user.id)
        .single();
      if (curErr) {
        if (isNotFoundDbError(curErr)) return bad("Not found", 404);
        return bad(formatScheduledRemindersDbError(curErr.message), 500);
      }
      if (!cur) return bad("Not found", 404);
      const rf = cur.repeat_frequency as RepeatFrequency;
      if (rf === "once") {
        const { data, error } = await sb
          .from("scheduled_reminders")
          .update({ is_completed: true, updated_at: new Date().toISOString() })
          .eq("id", id)
          .eq("user_id", u.user.id)
          .select("*")
          .single();
        if (error) {
          if (isNotFoundDbError(error)) return bad("Not found", 404);
          return bad(formatScheduledRemindersDbError(error.message), 500);
        }
        return NextResponse.json({ ok: true, reminder: dbRowToReminder(data as never) });
      }
      const nextDue = nextDueAfterPaidYmd(cur.due_date, rf);
      const { data, error } = await sb
        .from("scheduled_reminders")
        .update({ due_date: nextDue, updated_at: new Date().toISOString() })
        .eq("id", id)
        .eq("user_id", u.user.id)
        .select("*")
        .single();
      if (error) {
        if (isNotFoundDbError(error)) return bad("Not found", 404);
        return bad(formatScheduledRemindersDbError(error.message), 500);
      }
      return NextResponse.json({ ok: true, reminder: dbRowToReminder(data as never) });
    }

    const notifyInPatch =
      "notify7DaysBefore" in patch ||
      "notify3DaysBefore" in patch ||
      "notify1DayBefore" in patch ||
      "notifyAtDueTime" in patch ||
      "notifyOverdue" in patch;

    if (notifyInPatch) {
      const { data: cur, error: curErr } = await sb
        .from("scheduled_reminders")
        .select("*")
        .eq("id", id)
        .eq("user_id", u.user.id)
        .single();
      if (curErr) {
        if (isNotFoundDbError(curErr)) return bad("Not found", 404);
        return bad(formatScheduledRemindersDbError(curErr.message), 500);
      }
      if (!cur) return bad("Not found", 404);
      const row = cur as ScheduledReminderDbRow;
      const registered = ensureEmailNotifyRegistration({
        notify7DaysBefore: patch.notify7DaysBefore ?? row.notify_7d,
        notify3DaysBefore: patch.notify3DaysBefore ?? row.notify_3d,
        notify1DayBefore: patch.notify1DayBefore ?? row.notify_1d,
        notifyAtDueTime: patch.notifyAtDueTime ?? row.notify_at_due,
        notifyOverdue: patch.notifyOverdue ?? row.notify_overdue,
      });
      patch.notify7DaysBefore = registered.notify7DaysBefore;
      patch.notify3DaysBefore = registered.notify3DaysBefore;
      patch.notify1DayBefore = registered.notify1DayBefore;
      patch.notifyAtDueTime = registered.notifyAtDueTime;
      patch.notifyOverdue = registered.notifyOverdue;
    }

    if (patch.sharedWithFamily === false) {
      const { error: unshareError } = await sb.rpc(
        "unshare_personal_reminder",
        { p_reminder_id: id },
      );
      if (unshareError) {
        return bad(
          formatScheduledRemindersDbError(unshareError.message),
          unshareError.code === "42501" ? 403 : 500,
        );
      }
    }

    const update = reminderPatchToUpdate(patch);
    // Hard-guard: never rewrite identity / paid / history columns on edit.
    delete (update as Record<string, unknown>).user_id;
    delete (update as Record<string, unknown>).created_at;
    delete (update as Record<string, unknown>).is_completed;
    delete (update as Record<string, unknown>).last_email_sent_at;

    const meaningfulKeys = Object.keys(update).filter((k) => k !== "updated_at");
    if (!meaningfulKeys.length && patch.sharedWithFamily !== false) return bad("No valid fields to update");

    const { data, error } = await sb
      .from("scheduled_reminders")
      .update(update)
      .eq("id", id)
      .eq("user_id", u.user.id)
      .select("*")
      .single();
    if (error) {
      if (isNotFoundDbError(error)) return bad("Not found", 404);
      return bad(formatScheduledRemindersDbError(error.message), 500);
    }
    return NextResponse.json({
      ok: true,
      reminder: dbRowToReminder(data as never),
      scheduleResynced: scheduleTouched,
    });
  } catch (e) {
    return bad(e instanceof Error ? e.message : "Server error", 500);
  }
}

export async function DELETE(_request: Request, ctx: { params: Promise<{ id: string }> }) {
  if (!isSupabaseConfigured()) return bad("Supabase is not configured", 503);
  const { id } = await Promise.resolve(ctx.params);
  if (!id) return bad("Missing id");
  try {
    const sb = await createServerSupabaseClient();
    const { data: u } = await sb.auth.getUser();
    if (!u.user) return bad("Unauthorized", 401);
    const { error } = await sb.from("scheduled_reminders").delete().eq("id", id).eq("user_id", u.user.id);
    if (error) return bad(formatScheduledRemindersDbError(error.message), 500);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return bad(e instanceof Error ? e.message : "Server error", 500);
  }
}
