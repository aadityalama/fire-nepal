import type { FamilySharedReminderView } from "@/lib/family-household/types";

/** Sort key: due date + time (HH:MM). */
export function sharedReminderSortKey(r: Pick<FamilySharedReminderView, "dueDate" | "dueTime">): string {
  const time = (r.dueTime || "09:00").slice(0, 5);
  return `${r.dueDate}T${time}`;
}

export function sortSharedRemindersByDue(
  reminders: FamilySharedReminderView[],
): FamilySharedReminderView[] {
  return [...reminders].sort((a, b) => {
    const byDue = sharedReminderSortKey(a).localeCompare(sharedReminderSortKey(b));
    if (byDue !== 0) return byDue;
    return a.title.localeCompare(b.title);
  });
}

/** Earliest due reminders for the compact dashboard strip. */
export function nextSharedReminders(
  reminders: FamilySharedReminderView[],
  limit = 3,
): FamilySharedReminderView[] {
  return sortSharedRemindersByDue(reminders).slice(0, Math.max(0, limit));
}

export function countUpcomingSharedReminders(reminders: FamilySharedReminderView[]): number {
  return reminders.filter((r) => r.paymentStatus !== "overdue").length;
}

export function memberInitials(displayName: string | null | undefined, email: string | null | undefined): string {
  const name = (displayName ?? "").trim();
  if (name) {
    const parts = name.split(/\s+/).filter(Boolean);
    if (parts.length >= 2) return `${parts[0]![0] ?? ""}${parts[1]![0] ?? ""}`.toUpperCase();
    return name.slice(0, 2).toUpperCase();
  }
  const local = (email ?? "").split("@")[0]?.trim() ?? "";
  if (local.length >= 2) return local.slice(0, 2).toUpperCase();
  if (local.length === 1) return local.toUpperCase();
  return "FM";
}

/** Never surface raw UUIDs — prefer display name, then email local-part, then generic label. */
export function memberDisplayLabel(
  displayName: string | null | undefined,
  email: string | null | undefined,
): string {
  const name = (displayName ?? "").trim();
  if (name) return name;
  const mail = (email ?? "").trim();
  if (mail) {
    const local = mail.split("@")[0]?.trim();
    if (local) return local;
  }
  return "Family member";
}
