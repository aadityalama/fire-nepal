"use client";

import { useCallback, useEffect, useState } from "react";
import { BellRing, Loader2, MoreVertical, Pencil, Trash2, UserPlus, Users } from "lucide-react";
import { toast } from "sonner";
import { EliteUpgradeCard } from "@/components/family-household/EliteUpgradeCard";
import { EliteUpgradeModal } from "@/components/family-household/EliteUpgradeModal";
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

type DetailResponse = {
  ok: boolean;
  household: FamilyHousehold;
  membership: FamilyHouseholdMember;
  members: FamilyHouseholdMember[];
  invitations: FamilyHouseholdInvitation[];
  accessMode?: "manage" | "readonly" | "blocked";
  error?: string;
};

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
        "Delete this family group? Members, invitations, shares and group notification history will be removed. Personal reminders will remain. Type DELETE to confirm."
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
      // Never claim email success from in-app alone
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

  const card = light ? "border-emerald-200/80 bg-white/90" : "border-white/10 bg-black/25";

  if (loading) {
    return (
      <div className={`relative z-10 rounded-2xl border p-4 ${card}`}>
        <p className="flex items-center gap-2 text-sm font-semibold text-slate-600 dark:text-zinc-400">
          <Loader2 className="animate-spin" size={16} /> Loading family household…
        </p>
      </div>
    );
  }

  return (
    <section id="family-household-workspace" className={`relative z-10 scroll-mt-24 rounded-2xl border p-4 sm:p-5 ${card}`}>
      <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-start sm:justify-between">
        <div className="min-w-0">
          <p className="text-[11px] font-black uppercase tracking-[0.16em] text-emerald-700/90 dark:text-emerald-300/75">
            Smart Family Reminders
          </p>
          <h3 className="mt-1 text-lg font-black text-slate-900 dark:text-white">Family Workspace</h3>
          <p className="mt-1 text-xs font-semibold text-slate-600 dark:text-zinc-400">
            Create a household, invite members, share reminders explicitly, then notify with real delivery results.
          </p>
        </div>
        {activeId ? (
          <button
            type="button"
            disabled={busy || familyWritesPaused}
            onClick={() => void previewNotify()}
            className={`${btnBase} w-full bg-gradient-to-r from-emerald-500 to-lime-400 text-emerald-950 shadow-lg shadow-emerald-500/20 sm:w-auto`}
          >
            <BellRing size={16} />
            Notify Family Members
          </button>
        ) : null}
      </div>

      {loadError && !isFamilyEliteRequiredError(loadError) ? (
        <div
          role="alert"
          className={`mt-4 rounded-xl border px-3 py-3 text-xs font-semibold ${
            light ? "border-amber-300/80 bg-amber-50 text-amber-950" : "border-amber-400/30 bg-amber-500/10 text-amber-50"
          }`}
        >
          {loadError}
        </div>
      ) : null}

      {!households.length ? (
        <div className="mt-4 grid gap-3">
          <p className="text-sm font-semibold text-slate-700 dark:text-zinc-300">
            No household yet. Create one to invite family and notify shared reminders.
          </p>
          {!isEliteOwner ? <EliteUpgradeCard onOpenModal={openEliteUpgrade} /> : null}
          <div className="flex flex-col gap-2 sm:flex-row">
            <input
              value={createName}
              onChange={(e) => setCreateName(e.target.value)}
              placeholder="Household name"
              disabled={!isEliteOwner}
              className={`min-h-[48px] flex-1 rounded-xl border px-3 text-sm font-semibold touch-manipulation sm:min-h-[44px] disabled:opacity-60 ${
                light ? "border-emerald-200 bg-white" : "border-white/10 bg-black/30 text-white"
              }`}
            />
            <button
              type="button"
              disabled={busy || !signedIn}
              onClick={() => void createHousehold()}
              className={`${btnBase} w-full border border-amber-400/35 bg-gradient-to-r from-amber-500/20 to-amber-600/10 text-amber-950 dark:text-amber-50 sm:w-auto`}
            >
              {busy ? <Loader2 className="animate-spin" size={16} /> : <Users size={16} />}
              Create Family Household
            </button>
          </div>
        </div>
      ) : (
        <div className="mt-4 grid gap-4">
          {households.length > 1 ? (
            <label className="grid gap-1">
              <span className="text-[11px] font-black uppercase tracking-wide text-slate-500">Active household</span>
              <select
                value={activeId ?? ""}
                onChange={(e) => setActiveId(e.target.value)}
                className={`min-h-[48px] rounded-xl border px-2 text-sm font-bold touch-manipulation sm:min-h-[44px] ${
                  light ? "border-emerald-200 bg-white" : "border-white/10 bg-black/30 text-white"
                }`}
              >
                {households.map((h) => (
                  <option key={h.id} value={h.id}>
                    {h.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="text-sm font-black text-slate-900 dark:text-white">{households[0]?.name}</p>
          )}

          {canManageGroup ? (
            <div className="relative flex justify-end">
              <button
                type="button"
                aria-label="Manage family group"
                aria-expanded={groupMenu}
                disabled={busy}
                onClick={() => setGroupMenu(!groupMenu)}
                className={`${btnBase} border border-slate-300 dark:border-white/10`}
              >
                <MoreVertical size={18} /> Manage Family
              </button>
              {groupMenu ? (
                <div className="absolute right-0 top-full z-30 mt-2 grid min-w-[220px] gap-1 rounded-xl border border-slate-200 bg-white p-2 shadow-xl dark:border-white/10 dark:bg-zinc-900">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void manageGroup("rename")}
                    className={`${btnBase} justify-start text-slate-800 dark:text-white`}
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

          {detail && familyWritesPaused ? (
            detail.membership.role === "owner" && accessMode === "readonly" ? (
              <EliteUpgradeCard onOpenModal={openEliteUpgrade} />
            ) : (
              <p className="rounded-xl border border-amber-300/80 bg-amber-50 px-3 py-3 text-xs font-semibold text-amber-950 dark:border-amber-400/30 dark:bg-amber-500/10 dark:text-amber-50">
                {accessMode === "blocked"
                  ? "Family access is blocked while the owner is suspended or archived. Personal reminders still work. Nothing was deleted."
                  : "This Family Workspace is read-only until the owner renews Elite. Shared reminders stay visible. Personal reminders still work."}
              </p>
            )
          ) : null}

          {detail?.membership.role === "owner" && !familyWritesPaused ? (
            <div className="flex flex-col gap-2 sm:flex-row">
              <input
                type="email"
                inputMode="email"
                autoComplete="email"
                value={inviteEmail}
                onChange={(e) => setInviteEmail(e.target.value)}
                placeholder="family@email.com"
                className={`min-h-[48px] flex-1 rounded-xl border px-3 text-sm font-semibold touch-manipulation sm:min-h-[44px] ${
                  light ? "border-emerald-200 bg-white" : "border-white/10 bg-black/30 text-white"
                }`}
              />
              <button
                type="button"
                disabled={busy}
                onClick={() => void invite()}
                className={`${btnBase} w-full border border-amber-400/30 bg-amber-500/15 text-amber-950 dark:text-amber-50 sm:w-auto`}
              >
                <UserPlus size={16} /> Invite Family Member
              </button>
            </div>
          ) : null}

          <div>
            <p className="text-[11px] font-black uppercase tracking-wide text-slate-500">Connected members</p>
            <ul className="mt-2 space-y-2">
              {(detail?.members ?? []).map((m) => (
                <li
                  key={m.id}
                  className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs font-bold ${
                    light ? "border-emerald-100 bg-emerald-50/40" : "border-white/10 bg-black/20"
                  }`}
                >
                  <span className="text-slate-800 dark:text-zinc-100">
                    {m.role === "owner" ? "Owner" : "Member"} · {m.userId.slice(0, 8)}…
                  </span>
                  {detail?.membership.role === "owner" && m.role !== "owner" ? (
                    <button
                      type="button"
                      aria-label="Remove member"
                      disabled={busy}
                      onClick={() => void removeMember(m.id)}
                      className="relative z-10 grid h-11 w-11 place-items-center rounded-lg border border-white/10 touch-manipulation"
                    >
                      <Trash2 size={14} />
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>

          {(detail?.invitations ?? []).filter((i) => i.status === "pending").length ? (
            <div>
              <p className="text-[11px] font-black uppercase tracking-wide text-slate-500">Pending invitations</p>
              <ul className="mt-2 space-y-1 text-xs font-semibold text-slate-700 dark:text-zinc-300">
                {detail!.invitations
                  .filter((i) => i.status === "pending")
                  .map((i) => (
                    <li key={i.id} className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 p-3 dark:border-white/10">
                      <span className="break-all">
                        {i.email} · {i.status} · expires {new Date(i.expiresAt).toLocaleString()}
                      </span>
                      {canManageGroup ? (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void cancelInvitation(i.id)}
                          className="min-h-[44px] rounded-lg border border-red-500/30 px-3 text-xs font-bold text-red-600 dark:text-red-400"
                        >
                          Cancel Invitation
                        </button>
                      ) : null}
                    </li>
                  ))}
              </ul>
            </div>
          ) : null}

          <div>
            <p className="text-[11px] font-black uppercase tracking-wide text-slate-500">Shared reminders</p>
            {shared.length ? (
              <ul className="mt-2 space-y-2">
                {shared.map((r) => (
                  <li
                    key={r.shareId}
                    className={`rounded-xl border px-3 py-2 text-xs font-semibold ${
                      light ? "border-emerald-100 bg-white/70" : "border-white/10 bg-black/20"
                    }`}
                  >
                    <p className="font-black text-slate-900 dark:text-white">{r.title}</p>
                    <p className="text-slate-600 dark:text-zinc-400">
                      {r.dueDate} {r.dueTime} ({r.timezone}) · {r.paymentStatus}
                      {r.amountNpr != null ? ` · NPR ${r.amountNpr.toLocaleString("en-IN")}` : ""}
                    </p>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-xs font-semibold text-slate-600 dark:text-zinc-400">
                No explicitly shared reminders yet. Open a reminder → Share with family → confirm household share.
              </p>
            )}
          </div>
        </div>
      )}

      {preview ? (
        <div className="fixed inset-0 z-[90] flex items-end justify-center sm:items-center sm:p-4">
          <button type="button" className="absolute inset-0 bg-black/60 touch-manipulation" aria-label="Close" onClick={() => setPreview(null)} />
          <div
            className={`relative z-10 w-full max-w-lg rounded-t-3xl border p-4 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-2xl sm:rounded-3xl ${
              light ? "border-emerald-200 bg-white" : "border-emerald-500/20 bg-[#030806]"
            }`}
          >
            <h4 className="text-lg font-black text-slate-900 dark:text-white">Confirm family notify</h4>
            <p className="mt-1 text-xs font-semibold text-slate-600 dark:text-zinc-400">
              {preview.householdName} · {preview.recipients.length} recipients · {preview.reminders.length} reminders · NPR{" "}
              {preview.totalUpcomingNpr.toLocaleString("en-IN")}
            </p>
            {preview.cooldownRemainingSeconds > 0 ? (
              <p className="mt-2 text-xs font-bold text-amber-700 dark:text-amber-200">Cooldown: {preview.cooldownRemainingSeconds}s remaining</p>
            ) : null}
            <ul className="mt-3 max-h-28 space-y-1 overflow-y-auto text-xs font-semibold text-slate-700 dark:text-zinc-300">
              {preview.recipients.map((r) => (
                <li key={r.userId}>{r.email}</li>
              ))}
            </ul>
            <ul className="mt-3 max-h-28 space-y-1 overflow-y-auto text-xs font-semibold text-slate-700 dark:text-zinc-300">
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
