"use client";

import { useSearchParams, useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import Link from "next/link";
import { useProductAuth } from "@/contexts/ProductAuthContext";
import { useFireTheme } from "@/contexts/FireThemeContext";

export function FamilyInviteAcceptClient() {
  const params = useSearchParams();
  const token = params.get("token")?.trim() || "";
  const { user, authMode } = useProductAuth();
  const router = useRouter();
  const { resolvedTheme } = useFireTheme();
  const light = resolvedTheme === "light";
  const [busy, setBusy] = useState(false);

  const accept = async () => {
    if (!token) {
      toast.error("Missing invitation token");
      return;
    }
    if (!user || authMode !== "supabase") {
      toast.error("Sign in with the invited email to accept");
      router.push(`/login?next=${encodeURIComponent(`/family/invite?token=${token}`)}`);
      return;
    }
    setBusy(true);
    try {
      const r = await fetch("/api/family-households/invitations/accept", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ token }),
      });
      const j = (await r.json()) as { ok?: boolean; householdId?: string; error?: string };
      if (!r.ok || !j.ok || !j.householdId) {
        toast.error(j.error ?? "Could not accept invitation");
        return;
      }
      toast.success("Joined household");
      router.push(`/family/household/${j.householdId}`);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="mx-auto max-w-lg px-4 py-10">
      <div
        className={`rounded-3xl border p-6 shadow-lg ${
          light ? "border-emerald-200/80 bg-white" : "border-emerald-500/15 bg-[#030806]"
        }`}
      >
        <p className="text-[11px] font-black uppercase tracking-[0.16em] text-emerald-700 dark:text-emerald-300/80">
          Family invitation
        </p>
        <h1 className="mt-2 text-2xl font-black text-slate-900 dark:text-white">Join household</h1>
        <p className="mt-2 text-sm font-semibold text-slate-600 dark:text-zinc-400">
          Sign in with the invited email. Tokens are single-use and expire automatically.
        </p>
        {!token ? (
          <p className="mt-4 text-sm font-bold text-red-700 dark:text-red-300">This link is missing a token.</p>
        ) : (
          <button
            type="button"
            disabled={busy}
            onClick={() => void accept()}
            className="mt-6 inline-flex min-h-[48px] w-full items-center justify-center rounded-2xl bg-gradient-to-r from-emerald-500 to-lime-400 text-sm font-black text-emerald-950 disabled:opacity-60"
          >
            {busy ? "Accepting…" : "Accept invitation"}
          </button>
        )}
        <Link href="/family" className="mt-4 inline-flex text-xs font-black text-emerald-800 dark:text-emerald-200">
          Back to Family Hub
        </Link>
      </div>
    </div>
  );
}
