import { parseYmd, startOfLocalDay } from "@/lib/smart-reminders/date-utils";
import { utcToLocalYmd } from "@/lib/scheduled-reminders/schedule-logic";
import type { FamilySharedReminderView } from "@/lib/family-household/types";

export type ShareableReminderRow = {
  shareId: string;
  reminderId: string;
  title: string;
  amountNpr: number | null;
  dueDate: string;
  dueTime: string;
  timezone: string;
  repeatFrequency: string;
  isCompleted: boolean;
  isArchived: boolean;
  canEdit: boolean;
  canMarkPaid: boolean;
  autoNotifyFamily: boolean;
  ownerUserId: string;
};

/**
 * Manual family ping candidates:
 * - explicitly shared (caller already filtered)
 * - not paid/completed/archived/deleted
 * - overdue OR within yellow window days
 */
export function filterRemindersForFamilyPing(
  rows: ShareableReminderRow[],
  opts: { now?: Date; yellowWindowDays: number },
): FamilySharedReminderView[] {
  const now = opts.now ?? new Date();
  const windowDays = Math.min(60, Math.max(1, Math.round(opts.yellowWindowDays)));
  const out: FamilySharedReminderView[] = [];

  for (const r of rows) {
    if (r.isCompleted || r.isArchived) continue;
    const localToday = utcToLocalYmd(now, r.timezone || "Asia/Kathmandu");
    const due = r.dueDate;
    let paymentStatus: FamilySharedReminderView["paymentStatus"] = "scheduled";
    if (due < localToday) paymentStatus = "overdue";
    else {
      const dueDate = parseYmd(due);
      const today = startOfLocalDay(parseYmd(localToday));
      const diffDays = Math.round((dueDate.getTime() - today.getTime()) / 86_400_000);
      if (diffDays <= windowDays) paymentStatus = "upcoming";
      else paymentStatus = "scheduled";
    }

    if (paymentStatus === "scheduled") continue;

    out.push({
      shareId: r.shareId,
      reminderId: r.reminderId,
      title: r.title,
      amountNpr: r.amountNpr,
      dueDate: r.dueDate,
      dueTime: r.dueTime,
      timezone: r.timezone,
      repeatFrequency: r.repeatFrequency,
      paymentStatus,
      canEdit: r.canEdit,
      canMarkPaid: r.canMarkPaid,
      autoNotifyFamily: r.autoNotifyFamily,
      ownerUserId: r.ownerUserId,
    });
  }

  return out.sort((a, b) => a.dueDate.localeCompare(b.dueDate) || a.title.localeCompare(b.title));
}

export function sumUpcomingAmountsNpr(reminders: FamilySharedReminderView[]): number {
  return reminders.reduce((sum, r) => sum + (r.amountNpr != null && Number.isFinite(r.amountNpr) ? r.amountNpr : 0), 0);
}
