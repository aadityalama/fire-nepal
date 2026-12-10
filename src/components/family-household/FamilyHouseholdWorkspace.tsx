"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import {
  AlarmClock,
  BellRing,
  CalendarDays,
  Loader2,
  MoreVertical,
  Pencil,
  Search,
  Trash2,
  UserPlus,
  Users,
  Wallet,
} from "lucide-react";
import { toast } from "sonner";
import { EliteUpgradeModal } from "@/components/family-household/EliteUpgradeModal";
import { FamilyFieldLabel, FamilyInput, FamilySelect } from "@/components/family-module/ui/FamilyFormFields";
import { FamilyOverlay } from "@/components/family-module/ui/FamilyOverlay";
import { useFireMembership } from "@/contexts/FireMembershipContext";
import { useFireTheme } from "@/contexts/FireThemeContext";
import { useProductAuth } from "@/contexts/ProductAuthContext";
import {
  canOwnFamilyHousehold,
  isFamilyEliteRequiredError,
} from "@/lib/family-household/elite-upgrade";
import type {
  FamilyHousehold,
  FamilyHouseholdInvitation,
  FamilyHouseholdMember,
  FamilyNotifyPreview,
  FamilySharedReminderView,
} from "@/lib/family-household/types";
import {
  countUpcomingSharedReminders,
  memberDisplayLabel,
  memberInitials,
  nextSharedReminders,
  sortSharedRemindersByDue,
} from "@/lib/family-household/workspace-ui";

type DetailResponse = {
  ok: boolean;
  household: FamilyHousehold;
  membership: FamilyHouseholdMember;
  members: FamilyHouseholdMember[];
  invitations: FamilyHouseholdInvitation[];
  accessMode?: "manage" | "readonly" | "blocked";
  error?: string;
};

type ReminderStatusFilter = "all" | "overdue" | "upcoming" | "scheduled";

function formatAmount(amountNpr: number | null): string | null {
  if (amountNpr == null || !Number.isFinite(amountNpr)) return null;
  return `NPR ${Math.round(amountNpr).toLocaleString("en-IN")}`;
}

function formatDueLabel(r: FamilySharedReminderView): string {
  const time = (r.dueTime || "").slice(0, 5);
  const base = time ? `${r.dueDate} · ${time}` : r.dueDate;
  return r.timezone ? `${base} · ${r.timezone}` : base;
}

function statusTone(status: FamilySharedReminderView["paymentStatus"], light: boolean): string {
  if (status === "overdue") {
    return light ? "border-red-200 bg-red-50 text-red-800" : "border-red-400/30 bg-red-500/10 text-red-200";
  }
  if (status === "upcoming") {
    return light ? "border-amber-200 bg-amber-50 text-amber-900" : "border-amber-400/30 bg-amber-500/10 text-amber-100";
  }
  return light ? "border-emerald-200 bg-emerald-50 text-emerald-900" : "border-emerald-400/25 bg-emerald-500/10 text-emerald-100";
}

function ReminderIcon({ reminder }: { reminder: FamilySharedReminderView }) {
  if (reminder.amountNpr != null) return <Wallet size={16} aria-hidden />;
  if (reminder.paymentStatus === "overdue") return <AlarmClock size={16} aria-hidden />;
  return <CalendarDays size={16} aria-hidden />;
}

function MemberAvatar({
  member,
  light,
}: {
  member: FamilyHouseholdMember;
  light: boolean;
}) {
  const initials = memberInitials(member.displayName, member.email);
  if (member.avatarUrl) {
    return (
      // eslint-disable-next-line @next/next/no-img-element -- remote profile URLs from user_profiles
      <img
        src={member.avatarUrl}
        alt=""
        className="h-11 w-11 rounded-2xl object-cover ring-1 ring-white/15"
      />
    );
  }
  return (
    <div
      className={`grid h-11 w-11 place-items-center rounded-2xl text-xs font-black ${
        light
          ? "bg-gradient-to-br from-emerald-200 to-lime-200 text-emerald-950"
          : "bg-gradient-to-br from-emerald-400/30 to-lime-300/20 text-emerald-50"
      }`}
      aria-hidden
    >
      {initials}
    </div>
  );
}

export function FamilyHouseholdWorkspace({ yellowWindowDays = 10 }: { yellowWindowDays?: number }) {
  const { resolvedTheme } = useFireTheme();
  const light = resolvedTheme === "light";
  const { user, authMode } = useProductAuth();
  const { membership } = useFireMembership();
  const signedIn = Boolean(user) && authMode === "supabase";
  const isEliteOwner = canOwnFamilyHousehold(membership.accessPlan);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [households, setHouseholds] = useState<FamilyHousehold[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [detail, setDetail] = useState<DetailResponse | null>(null);
  const accessMode = detail?.accessMode ?? "blocked";
  const familyWritesPaused = accessMode !== "manage";
  const [shared, setShared] = useState<FamilySharedReminderView[]>([]);
  const [inviteEmail, setInviteEmail] = useState("");
  const [createName, setCreateName] = useState("My Family");
  const [preview, setPreview] = useState<FamilyNotifyPreview | null>(null);
  const [busy, setBusy] = useState(false);
  const [groupMenu, setGroupMenu] = useState(false);
  const [eliteUpgradeOpen, setEliteUpgradeOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [viewAllOpen, setViewAllOpen] = useState(false);
  const [reminderQuery, setReminderQuery] = useState("");
  const [reminderStatus, setReminderStatus] = useState<ReminderStatusFilter>("all");
  const [sharedLoading, setSharedLoading] = useState(false);

  const canManageGroup =
    detail?.household.id === activeId &&
    detail?.membership.role === "owner" &&
    !familyWritesPaused;

  const openEliteUpgrade = useCallback(() => {
    setLoadError(null);
    setEliteUpgradeOpen(true);
  }, []);

  const handleFamilyApiDenial = useCallback(
    (message: string, opts?: { toast?: boolean }) => {
      if (isFamilyEliteRequiredError(message)) {
        openEliteUpgrade();
        return true;
      }
      if (opts?.toast !== false) toast.error(message);
      return false;
    },
    [openEliteUpgrade],
  );

  const btnBase =
    "relative z-10 inline-flex min-h-[48px] touch-manipulation items-center justify-center gap-2 rounded-xl px-4 text-xs font-black transition active:scale-[0.99] disabled:pointer-events-none disabled:opacity-60 sm:min-h-[44px]";

  const refresh = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      if (!signedIn) {
        setHouseholds([]);
        setActiveId(null);
        setLoadError("Sign in with Supabase to create a family household and notify members.");
        return;
      }
      const r = await fetch("/api/family-households", { credentials: "include", cache: "no-store" });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; households?: FamilyHousehold[]; error?: string };
      if (!r.ok || !j.ok) {
        const msg = j.error ?? `Could not load households (${r.status})`;
        setLoadError(msg);
        setHouseholds([]);
        setActiveId(null);
        return;
      }
      const list = j.households ?? [];
      setHouseholds(list);
      setActiveId((prev) => (prev && list.some((h) => h.id === prev) ? prev : list[0]?.id ?? null));
    } catch (e) {
      setLoadError(e instanceof Error ? e.message : "Network error loading households");
      setHouseholds([]);
    } finally {
      setLoading(false);
    }
  }, [signedIn]);

  const loadDetail = useCallback(
    async (id: string) => {
      setSharedLoading(true);
      try {
        const [dRes, sRes] = await Promise.all([
          fetch(`/api/family-households/${id}`, { credentials: "include", cache: "no-store" }),
          fetch(`/api/family-households/${id}/shares?yellowWindowDays=${yellowWindowDays}`, {
            credentials: "include",
            cache: "no-store",
          }),
        ]);
        const dJson = (await dRes.json().catch(() => ({}))) as DetailResponse;
        const sJson = (await sRes.json().catch(() => ({}))) as {
          ok?: boolean;
          reminders?: FamilySharedReminderView[];
          error?: string;
        };
        if (!dRes.ok || !dJson.ok) {
          setLoadError(dJson.error ?? "Could not load household details");
          setDetail(null);
          return;
        }
        setDetail(dJson);
        setShared(sJson.reminders ?? []);
        setLoadError(null);
      } catch (e) {
        setLoadError(e instanceof Error ? e.message : "Network error loading household");
      } finally {
        setSharedLoading(false);
      }
    },
    [yellowWindowDays],
  );

  useEffect(() => {
    const t = window.setTimeout(() => {
      void refresh();
    }, 0);
    return () => window.clearTimeout(t);
  }, [refresh]);

  useEffect(() => {
    if (!activeId) return;
    const t = window.setTimeout(() => {
      void loadDetail(activeId);
    }, 0);
    return () => window.clearTimeout(t);
  }, [activeId, loadDetail]);

  const createHousehold = async () => {
    if (!signedIn) {
      toast.error("Sign in required to create a family household");
      return;
    }
    if (!isEliteOwner) {
      openEliteUpgrade();
      return;
    }
    setBusy(true);
    try {
      const r = await fetch("/api/family-households", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ name: createName.trim() || "My Family" }),
      });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string; household?: FamilyHousehold };
      if (!r.ok || !j.ok || !j.household) {
        const msg = j.error ?? `Could not create household (${r.status})`;
        if (handleFamilyApiDenial(msg, { toast: true })) {
          setLoadError(null);
          return;
        }
        setLoadError(msg);
        return;
      }
      toast.success("Family household created");
      setCreateName("My Family");
      setActiveId(j.household.id);
      await refresh();
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Network error creating household";
      if (handleFamilyApiDenial(msg)) {
        setLoadError(null);
        return;
      }
      setLoadError(msg);
    } finally {
      setBusy(false);
    }
  };

  const invite = async () => {
    if (!activeId || !inviteEmail.trim()) {
      toast.error("Enter a family member email");
      return;
    }
    if (!isEliteOwner) {
      openEliteUpgrade();
      return;
    }
    setBusy(true);
    try {
      const r = await fetch(`/api/family-households/${activeId}/invitations`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: inviteEmail.trim() }),
      });
      const j = (await r.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        emailSent?: boolean;
        emailError?: string;
      };
      if (!r.ok || !j.ok) {
        handleFamilyApiDenial(j.error ?? "Invite failed");
        return;
      }
      if (j.emailSent) toast.success("Invitation email sent");
      else toast.message("Invitation created", { description: j.emailError ?? "Email not sent — check Resend config" });
      setInviteEmail("");
      setInviteOpen(false);
      await loadDetail(activeId);
    } catch (e) {
      handleFamilyApiDenial(e instanceof Error ? e.message : "Network error sending invite");
    } finally {
      setBusy(false);
    }
  };

  const manageGroup = async (action: "rename" | "delete") => {
    if (!activeId || !canManageGroup || busy) return;

    let payload: Record<string, string> = { action };

    if (action === "rename") {
      const name = window.prompt("Edit Family Name", detail?.household.name ?? "");
      if (name === null) return;
      if (!name.trim() || name.trim().length > 120) {
        toast.error("Enter a valid family name (1–120 characters)");
        return;
      }
      payload = { action, name: name.trim() };
    } else {
      const confirmation = window.prompt(
        "Delete this family group? Members, invitations, shares and group notification history will be removed. Personal reminders will remain. Type DELETE to confirm.",
      );
      if (confirmation !== "DELETE") return;
      payload = { action, confirmation };
    }

    setBusy(true);
    try {
      const r = await fetch(`/api/family-households/${activeId}`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload),
      });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!r.ok || !j.ok) {
        handleFamilyApiDenial(j.error ?? "Could not update family group");
        return;
      }

      setGroupMenu(false);
      setPreview(null);

      if (action === "delete") {
        setDetail(null);
        setShared([]);
        setActiveId(null);
        toast.success("Family group deleted");
      } else {
        toast.success("Family name updated");
        await loadDetail(activeId);
      }

      await refresh();
    } catch (e) {
      handleFamilyApiDenial(e instanceof Error ? e.message : "Network error");
    } finally {
      setBusy(false);
    }
  };

  const cancelInvitation = async (inviteId: string) => {
    if (!activeId || !canManageGroup || busy) return;
    if (!window.confirm("Cancel this invitation?")) return;

    setBusy(true);
    try {
      const r = await fetch(`/api/family-households/${activeId}/invitations`, {
        method: "PATCH",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ inviteId, action: "revoke" }),
      });
      const j = await r.json().catch(() => ({}));
      if (!r.ok || !j.ok) {
        toast.error(j.error ?? "Could not cancel invitation");
        return;
      }
      toast.success("Invitation cancelled");
      await loadDetail(activeId);
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Network error");
    } finally {
      setBusy(false);
    }
  };

  const previewNotify = async () => {
    if (!activeId) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/family-households/${activeId}/notify`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: false, yellowWindowDays }),
      });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; preview?: FamilyNotifyPreview; error?: string };
      if (!r.ok || !j.ok || !j.preview) {
        handleFamilyApiDenial(j.error ?? "Could not build notify preview");
        return;
      }
      setPreview(j.preview);
    } catch (e) {
      handleFamilyApiDenial(e instanceof Error ? e.message : "Network error building preview");
    } finally {
      setBusy(false);
    }
  };

  const confirmNotify = async () => {
    if (!activeId || !preview) return;
    setBusy(true);
    try {
      const idempotencyKey = `ping_${activeId}_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const r = await fetch(`/api/family-households/${activeId}/notify`, {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ confirm: true, yellowWindowDays, idempotencyKey }),
      });
      const j = (await r.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        delivery?: { inAppSent: number; emailSent: number; emailFailed: number; rateLimited?: boolean };
      };
      if (!r.ok) {
        handleFamilyApiDenial(j.error ?? "Notify failed");
        return;
      }
      const d = j.delivery;
      if (d?.rateLimited) {
        toast.error(j.error ?? "Rate limited — wait before notifying again");
        return;
      }
      toast.success("Notify finished", {
        description: `In-app ${d?.inAppSent ?? 0} · Email sent ${d?.emailSent ?? 0} · Email failed ${d?.emailFailed ?? 0}`,
      });
      if ((d?.emailFailed ?? 0) > 0 && (d?.emailSent ?? 0) === 0) {
        toast.error("No emails delivered — check Resend configuration");
      }
      setPreview(null);
    } catch (e) {
      handleFamilyApiDenial(e instanceof Error ? e.message : "Network error sending notifications");
    } finally {
      setBusy(false);
    }
  };

  const removeMember = async (memberId: string) => {
    if (!activeId) return;
    if (!isEliteOwner && detail?.membership.role === "owner") {
      openEliteUpgrade();
      return;
    }
    if (!window.confirm("Remove this family member from the household?")) return;
    setBusy(true);
    try {
      const r = await fetch(`/api/family-households/${activeId}/members/${memberId}`, {
        method: "DELETE",
        credentials: "include",
      });
      const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!r.ok || !j.ok) {
        handleFamilyApiDenial(j.error ?? "Could not remove member");
        return;
      }
      toast.success("Member removed");
      await loadDetail(activeId);
    } catch (e) {
      handleFamilyApiDenial(e instanceof Error ? e.message : "Network error removing member");
    } finally {
      setBusy(false);
    }
  };

  const members = detail?.members ?? [];
  const memberCount = members.length;
  const householdName = detail?.household.name ?? households.find((h) => h.id === activeId)?.name ?? households[0]?.name;
  const upcomingCount = countUpcomingSharedReminders(shared);
  const previewReminders = nextSharedReminders(shared, 3);
  const pendingInvites = (detail?.invitations ?? []).filter((i) => i.status === "pending");

  const filteredReminders = useMemo(() => {
    const q = reminderQuery.trim().toLowerCase();
    return sortSharedRemindersByDue(shared).filter((r) => {
      if (reminderStatus !== "all" && r.paymentStatus !== reminderStatus) return false;
      if (!q) return true;
      return r.title.toLowerCase().includes(q);
    });
  }, [shared, reminderQuery, reminderStatus]);

  const shell = light
    ? "border-emerald-200/70 bg-gradient-to-br from-white via-emerald-50/80 to-lime-50/50 shadow-[0_24px_60px_-40px_rgba(16,185,129,0.35)]"
    : "border-emerald-400/20 bg-gradient-to-br from-emerald-500/[0.12] via-[#04140f]/90 to-black/50 shadow-[0_28px_70px_-42px_rgba(0,0,0,0.85)]";

  // Hooks above must run unconditionally — loading UI below.
  if (loading) {
    return (
      <div className={`relative z-10 overflow-hidden rounded-[1.75rem] border p-5 backdrop-blur-xl ${shell}`}>
        <p className="flex items-center gap-2 text-sm font-semibold text-slate-600 dark:text-zinc-400">
          <Loader2 className="animate-spin" size={16} /> Loading family household…
        </p>
      </div>
    );
  }

  return (
    <section
      id="family-household-workspace"
      className={`relative z-10 scroll-mt-24 overflow-hidden rounded-[1.75rem] border p-4 backdrop-blur-xl sm:p-5 ${shell}`}
    >
      <div
        className={`pointer-events-none absolute -right-16 -top-20 h-56 w-56 rounded-full blur-3xl ${
          light ? "bg-emerald-300/25" : "bg-emerald-400/20"
        }`}
        aria-hidden
      />
      <div
        className={`pointer-events-none absolute -bottom-24 -left-10 h-48 w-48 rounded-full blur-3xl ${
          light ? "bg-lime-200/30" : "bg-lime-300/10"
        }`}
        aria-hidden
      />

      {/* Header */}
      <div className="relative min-w-0">
        <p className={`text-[11px] font-black uppercase tracking-[0.18em] ${light ? "text-emerald-700/80" : "text-emerald-300/70"}`}>
          Family Hub
        </p>
        <h3 className={`mt-1 text-2xl font-black tracking-tight sm:text-3xl ${light ? "text-slate-900" : "text-white"}`}>
          Family Workspace
        </h3>
        <p className={`mt-1 text-sm font-semibold ${light ? "text-slate-600" : "text-emerald-100/65"}`}>
          Your family, connected together.
        </p>
        {householdName ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <span
              className={`inline-flex max-w-full items-center truncate rounded-full border px-3 py-1.5 text-sm font-black ${
                light
                  ? "border-emerald-200 bg-white/90 text-emerald-950"
                  : "border-emerald-400/25 bg-black/25 text-white"
              }`}
            >
              {householdName}
            </span>
            {households.length > 0 ? (
              <span
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-black ${
                  light
                    ? "border-emerald-200/80 bg-emerald-50 text-emerald-800"
                    : "border-white/10 bg-white/[0.06] text-emerald-100"
                }`}
              >
                <Users size={13} aria-hidden />
                {memberCount} connected
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {loadError && !isFamilyEliteRequiredError(loadError) ? (
        <div
          role="alert"
          className={`relative mt-4 rounded-xl border px-3 py-3 text-xs font-semibold ${
            light ? "border-amber-300/80 bg-amber-50 text-amber-950" : "border-amber-400/30 bg-amber-500/10 text-amber-50"
          }`}
        >
          {loadError}
        </div>
      ) : null}

      {!households.length ? (
        <div className="relative mt-5 grid gap-3">
          <p className={`text-sm font-semibold ${light ? "text-slate-700" : "text-zinc-300"}`}>
            No household yet. Create one to invite family and notify shared reminders.
          </p>
          <div className="flex flex-col gap-2 sm:flex-row">
            <FamilyInput
              light={light}
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              placeholder="Household name"
              className="min-h-[48px] flex-1 touch-manipulation sm:min-h-[44px]"
            />
            <button
              type="button"
              disabled={busy || !signedIn}
              onClick={() => void createHousehold()}
              className={`${btnBase} w-full border border-emerald-400/30 bg-emerald-500/15 text-emerald-950 dark:text-emerald-50 sm:w-auto`}
            >
              {busy ? <Loader2 className="animate-spin" size={16} /> : <Users size={16} />}
              Create Family Household
            </button>
          </div>
        </div>
      ) : (
        <div className="relative mt-5 grid gap-5 lg:grid-cols-2 lg:gap-6">
          {/* LEFT: household + members + invite + manage */}
          <div className="min-w-0 space-y-4">
            {households.length > 1 ? (
              <label className="grid gap-1">
                <span className={`text-[11px] font-black uppercase tracking-[0.16em] ${light ? "text-slate-500" : "text-emerald-100/50"}`}>
                  Active household
                </span>
                <FamilySelect
                  light={light}
                  value={activeId ?? ""}
                  onChange={(e) => setActiveId(e.target.value)}
                  className="min-h-[48px] touch-manipulation sm:min-h-[44px]"
                >
                  {households.map((h) => (
                    <option key={h.id} value={h.id}>
                      {h.name}
                    </option>
                  ))}
                </FamilySelect>
              </label>
            ) : null}

            {detail && familyWritesPaused ? (
              <p
                className={`rounded-xl border px-3 py-3 text-xs font-semibold ${
                  light
                    ? "border-amber-300/80 bg-amber-50 text-amber-950"
                    : "border-amber-400/30 bg-amber-500/10 text-amber-50"
                }`}
              >
                {accessMode === "blocked"
                  ? "Family access is blocked while the owner is suspended or archived. Personal reminders still work. Nothing was deleted."
                  : "This Family Workspace is read-only until the owner renews Elite. Shared reminders stay visible. Personal reminders still work."}
              </p>
            ) : null}

            <div className="flex flex-wrap items-center gap-2">
              {detail?.membership.role === "owner" && !familyWritesPaused ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => setInviteOpen(true)}
                  className={`${btnBase} border border-amber-400/30 bg-amber-500/15 text-amber-950 dark:text-amber-50`}
                >
                  <UserPlus size={16} /> Invite Member
                </button>
              ) : null}

              {canManageGroup ? (
                <div className="relative">
                  <button
                    type="button"
                    aria-label="Manage family group"
                    aria-expanded={groupMenu}
                    disabled={busy}
                    onClick={() => setGroupMenu(!groupMenu)}
                    className={`${btnBase} border ${light ? "border-slate-300 text-slate-800" : "border-white/10 text-emerald-50"}`}
                  >
                    <MoreVertical size={16} /> Manage Family
                  </button>
                  {groupMenu ? (
                    <div
                      className={`absolute left-0 top-full z-30 mt-2 grid min-w-[220px] gap-1 rounded-xl border p-2 shadow-xl ${
                        light ? "border-slate-200 bg-white" : "border-white/10 bg-[#071D17]"
                      }`}
                    >
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void manageGroup("rename")}
                        className={`${btnBase} justify-start ${light ? "text-slate-800" : "text-white"}`}
                      >
                        <Pencil size={16} /> Edit Family Name
                      </button>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() => void manageGroup("delete")}
                        className={`${btnBase} justify-start text-red-600 dark:text-red-400`}
                      >
                        <Trash2 size={16} /> Delete Family Group
                      </button>
                    </div>
                  ) : null}
                </div>
              ) : null}
            </div>

            <div>
              <div className="mb-2 flex items-center justify-between gap-2">
                <p className={`text-[11px] font-black uppercase tracking-[0.16em] ${light ? "text-slate-500" : "text-emerald-100/50"}`}>
                  Connected members
                </p>
                <span className={`text-xs font-bold ${light ? "text-slate-500" : "text-zinc-400"}`}>{memberCount}</span>
              </div>
              {members.length ? (
                <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {members.map((m) => {
                    const label = memberDisplayLabel(m.displayName, m.email);
                    return (
                      <li
                        key={m.id}
                        className={`flex items-center gap-3 rounded-2xl border px-3 py-2.5 ${
                          light ? "border-emerald-100 bg-white/80" : "border-white/10 bg-black/25"
                        }`}
                      >
                        <MemberAvatar member={m} light={light} />
                        <div className="min-w-0 flex-1">
                          <p className={`truncate text-sm font-black ${light ? "text-slate-900" : "text-white"}`}>{label}</p>
                          <p className={`text-[11px] font-bold uppercase tracking-wide ${light ? "text-emerald-700" : "text-emerald-300/80"}`}>
                            {m.role === "owner" ? "Owner" : "Member"}
                          </p>
                        </div>
                        {detail?.membership.role === "owner" && m.role !== "owner" ? (
                          <button
                            type="button"
                            aria-label={`Remove ${label}`}
                            disabled={busy || familyWritesPaused}
                            onClick={() => void removeMember(m.id)}
                            className="relative z-10 grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-white/10 touch-manipulation"
                          >
                            <Trash2 size={14} />
                          </button>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className={`text-xs font-semibold ${light ? "text-slate-600" : "text-zinc-400"}`}>No members loaded yet.</p>
              )}
            </div>

            {pendingInvites.length ? (
              <div>
                <p className={`text-[11px] font-black uppercase tracking-[0.16em] ${light ? "text-slate-500" : "text-emerald-100/50"}`}>
                  Pending invitations
                </p>
                <ul className="mt-2 space-y-2">
                  {pendingInvites.map((i) => (
                    <li
                      key={i.id}
                      className={`flex flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2.5 text-xs font-semibold ${
                        light ? "border-slate-200 bg-white/80 text-slate-700" : "border-white/10 bg-black/20 text-zinc-300"
                      }`}
                    >
                      <span className="min-w-0 break-all">
                        {i.email} · expires {new Date(i.expiresAt).toLocaleString()}
                      </span>
                      {canManageGroup ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void cancelInvitation(i.id)}
                          className="min-h-[40px] rounded-lg border border-red-500/30 px-3 text-xs font-bold text-red-600 dark:text-red-400"
                        >
                          Cancel
                        </button>
                      ) : null}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>

          {/* RIGHT: reminder summary + next 3 + view all */}
          <div className="min-w-0 space-y-4">
            <div className="grid grid-cols-2 gap-2">
              <div
                className={`rounded-2xl border p-3 ${
                  light ? "border-emerald-200/80 bg-white/85" : "border-white/10 bg-black/30"
                }`}
              >
                <p className={`text-[10px] font-black uppercase tracking-[0.14em] ${light ? "text-slate-500" : "text-emerald-100/45"}`}>
                  Total shared
                </p>
                <p className={`mt-1 text-2xl font-black tabular-nums ${light ? "text-slate-900" : "text-white"}`}>{shared.length}</p>
              </div>
              <div
                className={`rounded-2xl border p-3 ${
                  light ? "border-emerald-200/80 bg-white/85" : "border-white/10 bg-black/30"
                }`}
              >
                <p className={`text-[10px] font-black uppercase tracking-[0.14em] ${light ? "text-slate-500" : "text-emerald-100/45"}`}>
                  Upcoming
                </p>
                <p className={`mt-1 text-2xl font-black tabular-nums ${light ? "text-emerald-800" : "text-lime-100"}`}>
                  {upcomingCount}
                </p>
              </div>
            </div>

            <div>
              <p className={`text-[11px] font-black uppercase tracking-[0.16em] ${light ? "text-slate-500" : "text-emerald-100/50"}`}>
                Next shared reminders
              </p>
              {sharedLoading ? (
                <p className={`mt-2 flex items-center gap-2 text-xs font-semibold ${light ? "text-slate-600" : "text-zinc-400"}`}>
                  <Loader2 className="animate-spin" size={14} /> Loading reminders…
                </p>
              ) : previewReminders.length ? (
                <ul className="mt-2 space-y-2">
                  {previewReminders.map((r) => {
                    const amount = formatAmount(r.amountNpr);
                    return (
                      <li
                        key={r.shareId}
                        className={`rounded-2xl border px-3 py-3 ${
                          light ? "border-emerald-100 bg-white/90" : "border-white/10 bg-black/30"
                        }`}
                      >
                        <div className="flex items-start gap-3">
                          <span
                            className={`mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl ${
                              light ? "bg-emerald-50 text-emerald-800" : "bg-emerald-500/15 text-emerald-200"
                            }`}
                          >
                            <ReminderIcon reminder={r} />
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className={`truncate text-sm font-black ${light ? "text-slate-900" : "text-white"}`}>{r.title}</p>
                              <span className={`rounded-full border px-2 py-0.5 text-[10px] font-black uppercase tracking-wide ${statusTone(r.paymentStatus, light)}`}>
                                {r.paymentStatus}
                              </span>
                            </div>
                            <p className={`mt-1 text-xs font-semibold ${light ? "text-slate-600" : "text-zinc-400"}`}>
                              {formatDueLabel(r)}
                            </p>
                            {amount ? (
                              <p className={`mt-1 text-xs font-black tabular-nums ${light ? "text-emerald-800" : "text-lime-100"}`}>
                                {amount}
                              </p>
                            ) : null}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              ) : (
                <p className={`mt-2 text-xs font-semibold ${light ? "text-slate-600" : "text-zinc-400"}`}>
                  No explicitly shared reminders yet. Open a reminder → Share with family → confirm household share.
                </p>
              )}
            </div>

            <div className="flex flex-col gap-2">
              <button
                type="button"
                onClick={() => {
                  setReminderQuery("");
                  setReminderStatus("all");
                  setViewAllOpen(true);
                }}
                className={`${btnBase} w-full border ${
                  light
                    ? "border-emerald-200 bg-white text-emerald-900"
                    : "border-emerald-400/25 bg-white/[0.05] text-emerald-50"
                }`}
              >
                View All Reminders ({shared.length})
              </button>
              {activeId ? (
                <button
                  type="button"
                  disabled={busy || familyWritesPaused}
                  onClick={() => void previewNotify()}
                  className={`${btnBase} w-full bg-gradient-to-r from-emerald-500 to-lime-400 text-emerald-950 shadow-lg shadow-emerald-500/25`}
                >
                  <BellRing size={16} />
                  Notify Family Members
                </button>
              ) : null}
            </div>
          </div>
        </div>
      )}

      {/* Invite modal */}
      <FamilyOverlay
        open={inviteOpen}
        onClose={() => setInviteOpen(false)}
        title="Invite Family Member"
        description="Send an invitation email. The invitee must sign in with that email to accept."
        light={light}
        footer={
          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setInviteOpen(false)}
              className={`${btnBase} border ${light ? "border-slate-200 text-slate-800" : "border-white/10 text-zinc-100"}`}
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={busy || !inviteEmail.trim()}
              onClick={() => void invite()}
              className={`${btnBase} bg-gradient-to-r from-emerald-500 to-lime-400 text-emerald-950`}
            >
              {busy ? <Loader2 className="animate-spin" size={16} /> : <UserPlus size={16} />}
              Send invite
            </button>
          </div>
        }
      >
        <div>
          <FamilyFieldLabel light={light}>Email</FamilyFieldLabel>
          <FamilyInput
            light={light}
            type="email"
            inputMode="email"
            autoComplete="email"
            value={inviteEmail}
            onChange={(e) => setInviteEmail(e.target.value)}
            placeholder="family@email.com"
          />
        </div>
      </FamilyOverlay>

      {/* View all reminders modal */}
      <FamilyOverlay
        open={viewAllOpen}
        onClose={() => setViewAllOpen(false)}
        title="Shared reminders"
        description={`${filteredReminders.length} of ${shared.length} shown · sorted by due date`}
        light={light}
        wide
      >
        <div className="space-y-3">
          <div className="grid gap-2 sm:grid-cols-[1fr_auto]">
            <div className="relative">
              <Search
                size={16}
                className={`pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 ${light ? "text-slate-400" : "text-emerald-100/40"}`}
                aria-hidden
              />
              <FamilyInput
                light={light}
                className="pl-9"
                value={reminderQuery}
                onChange={(e) => setReminderQuery(e.target.value)}
                placeholder="Search by reminder title…"
              />
            </div>
            <FamilySelect
              light={light}
              value={reminderStatus}
              onChange={(e) => setReminderStatus(e.target.value as ReminderStatusFilter)}
              className="min-h-[54px] sm:min-w-[10rem]"
            >
              <option value="all">All statuses</option>
              <option value="overdue">Overdue</option>
              <option value="upcoming">Upcoming</option>
              <option value="scheduled">Scheduled</option>
            </FamilySelect>
          </div>

          {sharedLoading ? (
            <p className={`flex items-center gap-2 text-sm font-semibold ${light ? "text-slate-600" : "text-zinc-400"}`}>
              <Loader2 className="animate-spin" size={16} /> Loading…
            </p>
          ) : filteredReminders.length ? (
            <ul className="max-h-[min(52dvh,28rem)] space-y-2 overflow-y-auto overscroll-contain pr-1">
              {filteredReminders.map((r) => {
                const amount = formatAmount(r.amountNpr);
                return (
                  <li
                    key={r.shareId}
                    className={`rounded-2xl border px-3 py-3 ${
                      light ? "border-emerald-100 bg-white/90" : "border-white/10 bg-black/25"
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      <span
                        className={`mt-0.5 grid h-9 w-9 shrink-0 place-items-center rounded-xl ${
                          light ? "bg-emerald-50 text-emerald-800" : "bg-emerald-500/15 text-emerald-200"
                        }`}
                      >
                        <ReminderIcon reminder={r} />
                      </span>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className={`truncate text-sm font-black ${light ? "text-slate-900" : "text-white"}`}>{r.title}</p>
                          <span className={`rounded-full border px-2 py-0.5 text-[10px] font-black uppercase tracking-wide ${statusTone(r.paymentStatus, light)}`}>
                            {r.paymentStatus}
                          </span>
                        </div>
                        <p className={`mt-1 text-xs font-semibold ${light ? "text-slate-600" : "text-zinc-400"}`}>
                          {formatDueLabel(r)}
                        </p>
                        {amount ? (
                          <p className={`mt-1 text-xs font-black tabular-nums ${light ? "text-emerald-800" : "text-lime-100"}`}>
                            {amount}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  </li>
                );
              })}
            </ul>
          ) : (
            <p className={`rounded-xl border px-3 py-6 text-center text-sm font-semibold ${light ? "border-emerald-100 text-slate-600" : "border-white/10 text-zinc-400"}`}>
              {shared.length ? "No reminders match your filters." : "No shared reminders yet."}
            </p>
          )}
        </div>
      </FamilyOverlay>

      {preview ? (
        <div className="fixed inset-0 z-[90] flex items-end justify-center sm:items-center sm:p-4">
          <button type="button" className="absolute inset-0 bg-black/60 touch-manipulation" aria-label="Close" onClick={() => setPreview(null)} />
          <div
            className={`relative z-10 w-full max-w-lg rounded-t-3xl border p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl ${
              light ? "border-emerald-200 bg-white" : "border-emerald-500/20 bg-[#071D17]"
            }`}
          >
            <h4 className={`text-lg font-black ${light ? "text-slate-900" : "text-white"}`}>Confirm family notify</h4>
            <p className={`mt-1 text-xs font-semibold ${light ? "text-slate-600" : "text-zinc-400"}`}>
              {preview.householdName} · {preview.recipients.length} recipients · {preview.reminders.length} reminders · NPR{" "}
              {preview.totalUpcomingNpr.toLocaleString("en-IN")}
            </p>
            {preview.cooldownRemainingSeconds > 0 ? (
              <p className="mt-2 text-xs font-bold text-amber-700 dark:text-amber-200">
                Cool-down: {preview.cooldownRemainingSeconds}s remaining
              </p>
            ) : null}
            <ul className={`mt-3 max-h-28 space-y-1 overflow-y-auto text-xs font-semibold ${light ? "text-slate-700" : "text-zinc-300"}`}>
              {preview.recipients.map((r) => (
                <li key={r.userId}>{r.displayName?.trim() || r.email}</li>
              ))}
            </ul>
            <ul className={`mt-3 max-h-28 space-y-1 overflow-y-auto text-xs font-semibold ${light ? "text-slate-700" : "text-zinc-300"}`}>
              {preview.reminders.map((r) => (
                <li key={r.reminderId}>
                  {r.title} · {r.paymentStatus} · {r.dueDate}
                </li>
              ))}
            </ul>
            <div className="mt-4 flex flex-col gap-2 sm:flex-row">
              <button
                type="button"
                disabled={busy || preview.cooldownRemainingSeconds > 0 || !preview.recipients.length || !preview.reminders.length}
                onClick={() => void confirmNotify()}
                className={`${btnBase} flex-1 bg-gradient-to-r from-emerald-500 to-lime-400 text-emerald-950`}
              >
                Send notifications
              </button>
              <button
                type="button"
                onClick={() => setPreview(null)}
                className={`${btnBase} border px-5 ${light ? "border-slate-200 text-slate-800" : "border-white/10 text-zinc-100"}`}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      ) : null}

      <EliteUpgradeModal open={eliteUpgradeOpen} onClose={() => setEliteUpgradeOpen(false)} />
    </section>
  );
}
