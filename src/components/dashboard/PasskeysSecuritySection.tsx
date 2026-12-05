"use client";

import type { PasskeyListItem } from "@supabase/supabase-js";
import { Fingerprint, KeyRound, Loader2, Pencil, Plus, ShieldAlert, Trash2 } from "lucide-react";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { resolvePasskeyCapability, type PasskeyCapability } from "@/lib/auth/passkey-capability";
import { isPasskeyUserCancellation, mapPasskeyError } from "@/lib/auth/passkey-errors";
import { PASSKEY_STEP_UP_TTL_MS, isPasskeysFeatureEnabled } from "@/lib/auth/passkeys-config";
import {
  clearPasskeyStepUp,
  isPasskeyStepUpFresh,
  markPasskeyStepUp,
} from "@/lib/auth/passkey-step-up";
import { EncryptionBadge } from "@/components/security/SecurityUi";
import { useProductAuth } from "@/contexts/ProductAuthContext";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser-client";

function formatWhen(iso: string | undefined): string {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  try {
    return new Intl.DateTimeFormat(undefined, {
      dateStyle: "medium",
      timeStyle: "short",
    }).format(d);
  } catch {
    return d.toISOString();
  }
}

type StepUpMode = "register" | "remove" | null;

export function PasskeysSecuritySection() {
  const { user, authMode } = useProductAuth();
  const featureOn = isPasskeysFeatureEnabled();
  const [capability, setCapability] = useState<PasskeyCapability | null>(null);
  const [passkeys, setPasskeys] = useState<PasskeyListItem[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "err" | "info"; text: string } | null>(null);
  const [stepUpMode, setStepUpMode] = useState<StepUpMode>(null);
  const [stepUpPassword, setStepUpPassword] = useState("");
  const [pendingRemoveId, setPendingRemoveId] = useState<string | null>(null);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

  const enabled = passkeys.length > 0;

  const refreshList = useCallback(async () => {
    if (!featureOn || authMode !== "supabase") return;
    setLoadingList(true);
    try {
      const sb = getSupabaseBrowserClient();
      const { data, error } = await sb.auth.passkey.list();
      if (error) throw error;
      setPasskeys(Array.isArray(data) ? data : []);
    } catch (e) {
      setMsg({ tone: "err", text: mapPasskeyError(e, "manage") });
      setPasskeys([]);
    } finally {
      setLoadingList(false);
    }
  }, [featureOn, authMode]);

  useEffect(() => {
    let cancelled = false;
    void resolvePasskeyCapability().then((c) => {
      if (!cancelled) setCapability(c);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!featureOn || authMode !== "supabase" || !user) return;
    void refreshList();
  }, [featureOn, authMode, user, refreshList]);

  const verifyStepUpPassword = useCallback(async (): Promise<boolean> => {
    if (!user?.email) {
      setMsg({ tone: "err", text: "Your account email is required to confirm this action." });
      return false;
    }
    if (stepUpPassword.length < 6) {
      setMsg({ tone: "err", text: "Enter your current password to continue." });
      return false;
    }
    const sb = getSupabaseBrowserClient();
    const { error } = await sb.auth.signInWithPassword({
      email: user.email,
      password: stepUpPassword,
    });
    if (error) {
      setMsg({ tone: "err", text: "Password confirmation failed. Check your password and try again." });
      return false;
    }
    markPasskeyStepUp();
    setStepUpPassword("");
    return true;
  }, [user?.email, stepUpPassword]);

  const runRegister = useCallback(async () => {
    setBusy(true);
    setMsg(null);
    try {
      const sb = getSupabaseBrowserClient();
      const { data, error } = await sb.auth.registerPasskey();
      if (error) {
        if (isPasskeyUserCancellation(error)) {
          setMsg({ tone: "info", text: mapPasskeyError(error, "register") });
          return;
        }
        throw error;
      }
      setMsg({
        tone: "ok",
        text: data?.friendly_name
          ? `Passkey registered (${data.friendly_name}). You can sign in without a password on supported devices.`
          : "Passkey registered. You can sign in without a password on supported devices.",
      });
      await refreshList();
    } catch (e) {
      setMsg({ tone: "err", text: mapPasskeyError(e, "register") });
    } finally {
      setBusy(false);
      setStepUpMode(null);
      setPendingRemoveId(null);
    }
  }, [refreshList]);

  const runRemove = useCallback(
    async (passkeyId: string) => {
      setBusy(true);
      setMsg(null);
      try {
        const sb = getSupabaseBrowserClient();
        const { error } = await sb.auth.passkey.delete({ passkeyId });
        if (error) {
          if (isPasskeyUserCancellation(error)) {
            setMsg({ tone: "info", text: mapPasskeyError(error, "manage") });
            return;
          }
          throw error;
        }
        setMsg({ tone: "ok", text: "Passkey removed." });
        await refreshList();
      } catch (e) {
        setMsg({ tone: "err", text: mapPasskeyError(e, "manage") });
      } finally {
        setBusy(false);
        setStepUpMode(null);
        setPendingRemoveId(null);
      }
    },
    [refreshList],
  );

  const beginRegister = useCallback(() => {
    setMsg(null);
    if (!capability?.webAuthnSupported) {
      setMsg({
        tone: "err",
        text: "This browser does not support passkeys. Try Safari, Chrome, or Edge on a supported device.",
      });
      return;
    }
    if (isPasskeyStepUpFresh()) {
      void runRegister();
      return;
    }
    setStepUpMode("register");
    setPendingRemoveId(null);
  }, [capability?.webAuthnSupported, runRegister]);

  const beginRemove = useCallback((passkeyId: string) => {
    setMsg(null);
    setPendingRemoveId(passkeyId);
    if (isPasskeyStepUpFresh()) {
      void runRemove(passkeyId);
      return;
    }
    setStepUpMode("remove");
  }, [runRemove]);

  const onStepUpSubmit = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      if (busy) return;
      setMsg(null);
      setBusy(true);
      const ok = await verifyStepUpPassword();
      setBusy(false);
      if (!ok) return;
      if (stepUpMode === "register") {
        await runRegister();
        return;
      }
      if (stepUpMode === "remove" && pendingRemoveId) {
        await runRemove(pendingRemoveId);
      }
    },
    [busy, verifyStepUpPassword, stepUpMode, pendingRemoveId, runRegister, runRemove],
  );

  const onRenameSubmit = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      if (!renameId || busy) return;
      const friendlyName = renameValue.trim();
      if (!friendlyName) {
        setMsg({ tone: "err", text: "Enter a name for this passkey." });
        return;
      }
      if (friendlyName.length > 120) {
        setMsg({ tone: "err", text: "Passkey names can be at most 120 characters." });
        return;
      }
      setBusy(true);
      setMsg(null);
      try {
        const sb = getSupabaseBrowserClient();
        const { error } = await sb.auth.passkey.update({ passkeyId: renameId, friendlyName });
        if (error) throw error;
        setMsg({ tone: "ok", text: "Passkey renamed." });
        setRenameId(null);
        setRenameValue("");
        await refreshList();
      } catch (err) {
        setMsg({ tone: "err", text: mapPasskeyError(err, "manage") });
      } finally {
        setBusy(false);
      }
    },
    [renameId, renameValue, busy, refreshList],
  );

  if (!featureOn) {
    return (
      <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-6 backdrop-blur-xl">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-black uppercase tracking-[0.12em] text-emerald-300/70">
              Face ID &amp; Passkeys
            </h2>
            <p className="mt-3 max-w-2xl text-sm text-zinc-400">
              Passwordless sign-in with Face ID, Touch ID, fingerprint, Windows Hello, or a security key.
              This feature is installed but disabled by the{" "}
              <code className="rounded bg-black/40 px-1.5 py-0.5 text-[11px] text-emerald-200/80">
                NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED
              </code>{" "}
              flag until hosted Auth Passkeys are approved for this environment.
            </p>
          </div>
          <EncryptionBadge>Flag off</EncryptionBadge>
        </div>
        <p className="mt-4 text-xs leading-relaxed text-zinc-500">
          FIRE Nepal never receives Face ID, fingerprint images, or device PINs — only cryptographic public keys when
          the feature is enabled.
        </p>
      </div>
    );
  }

  if (authMode !== "supabase") {
    return (
      <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-6 backdrop-blur-xl">
        <h2 className="text-sm font-black uppercase tracking-[0.12em] text-emerald-300/70">Face ID &amp; Passkeys</h2>
        <p className="mt-3 text-sm text-zinc-400">
          Passkeys require Supabase cloud authentication. Configure{" "}
          <code className="rounded bg-black/40 px-1.5 py-0.5 text-[11px]">NEXT_PUBLIC_SUPABASE_URL</code> and{" "}
          <code className="rounded bg-black/40 px-1.5 py-0.5 text-[11px]">NEXT_PUBLIC_SUPABASE_ANON_KEY</code>.
        </p>
      </div>
    );
  }

  const enableLabel = capability?.enableLabel ?? "Enable Passkey";

  return (
    <div className="rounded-2xl border border-emerald-500/20 bg-gradient-to-br from-emerald-500/[0.08] via-white/[0.03] to-transparent p-6 backdrop-blur-xl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-black uppercase tracking-[0.12em] text-emerald-300/80">
              Face ID &amp; Passkeys
            </h2>
            <EncryptionBadge>{enabled ? "Enabled" : "Not enabled"}</EncryptionBadge>
          </div>
          <p className="max-w-2xl text-sm leading-relaxed text-emerald-50/70">
            Passwordless sign-in using your device biometric or a synced passkey. FIRE Nepal never receives Face ID,
            fingerprint images, or device PINs — only cryptographic public keys verified by Supabase Auth.
          </p>
        </div>
        <Fingerprint className="hidden h-10 w-10 shrink-0 text-emerald-400/50 sm:block" aria-hidden />
      </div>

      <div
        role="note"
        className="mt-4 flex gap-2 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-3 text-xs leading-relaxed text-amber-50/90"
      >
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden />
        <span>
          Adding or removing a passkey asks for your password in this app first (
          {Math.round(PASSKEY_STEP_UP_TTL_MS / 60000)}-minute window). This is an{" "}
          <strong className="font-black text-amber-100">application-layer</strong> control — not a Supabase Auth server
          guarantee unless MFA (AAL2) is enrolled. A stolen active session token could still call Auth passkey APIs
          directly.
        </span>
      </div>

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={busy || !capability?.webAuthnSupported}
          onClick={() => beginRegister()}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-lime-400 px-4 py-2.5 text-sm font-black text-emerald-950 shadow-lg shadow-emerald-500/20 transition enabled:hover:-translate-y-0.5 disabled:opacity-50"
        >
          {busy && stepUpMode === null ? (
            <Loader2 size={16} className="animate-spin" aria-hidden />
          ) : enabled ? (
            <Plus size={16} aria-hidden />
          ) : (
            <KeyRound size={16} aria-hidden />
          )}
          {enabled ? "Add another passkey" : enableLabel}
        </button>
        {loadingList ? (
          <span className="text-xs font-semibold text-zinc-500">Refreshing…</span>
        ) : (
          <span className="text-xs font-semibold text-zinc-400">
            {passkeys.length === 0
              ? "No passkeys registered"
              : `${passkeys.length} passkey${passkeys.length === 1 ? "" : "s"} registered`}
          </span>
        )}
      </div>

      {capability && !capability.webAuthnSupported ? (
        <p className="mt-3 text-sm font-semibold text-rose-300/90">
          Passkeys are not supported in this browser. Use a current Safari, Chrome, or Edge build over HTTPS.
        </p>
      ) : null}

      {stepUpMode ? (
        <form
          onSubmit={onStepUpSubmit}
          className="mt-5 space-y-3 rounded-xl border border-white/10 bg-black/35 p-4"
        >
          <p className="text-sm font-semibold text-white">
            {stepUpMode === "register"
              ? "Confirm your password to register a passkey"
              : "Confirm your password to remove this passkey"}
          </p>
          <label className="block">
            <span className="text-[11px] font-black uppercase tracking-[0.12em] text-emerald-200/45">
              Current password
            </span>
            <input
              type="password"
              autoComplete="current-password"
              value={stepUpPassword}
              onChange={(e) => setStepUpPassword(e.target.value)}
              disabled={busy}
              className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-4 py-3 text-sm text-white outline-none ring-emerald-500/30 focus:ring-2"
              required
              minLength={6}
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              disabled={busy}
              className="rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-black text-emerald-950 disabled:opacity-50"
            >
              {busy ? "Verifying…" : "Confirm & continue"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setStepUpMode(null);
                setPendingRemoveId(null);
                setStepUpPassword("");
                clearPasskeyStepUp();
              }}
              className="rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-black text-zinc-300"
            >
              Cancel
            </button>
          </div>
        </form>
      ) : null}

      {msg ? (
        <p
          role={msg.tone === "err" ? "alert" : "status"}
          className={`mt-4 text-sm font-semibold ${
            msg.tone === "ok" ? "text-emerald-300" : msg.tone === "err" ? "text-rose-300" : "text-amber-200"
          }`}
        >
          {msg.text}
        </p>
      ) : null}

      <div className="mt-6 space-y-3">
        {passkeys.map((pk) => (
          <div
            key={pk.id}
            className="rounded-xl border border-white/10 bg-black/30 px-4 py-3"
          >
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-black text-white">
                  {pk.friendly_name?.trim() || "Passkey"}
                </p>
                <p className="mt-1 text-xs text-zinc-400">
                  Registered {formatWhen(pk.created_at)}
                  {pk.last_used_at ? ` · Last used ${formatWhen(pk.last_used_at)}` : " · Not used for sign-in yet"}
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setRenameId(pk.id);
                    setRenameValue(pk.friendly_name ?? "");
                  }}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-white/15 bg-white/5 px-3 py-2 text-xs font-black text-zinc-200 disabled:opacity-50"
                >
                  <Pencil size={14} aria-hidden />
                  Rename
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => beginRemove(pk.id)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-black text-rose-100 disabled:opacity-50"
                >
                  <Trash2 size={14} aria-hidden />
                  Remove
                </button>
              </div>
            </div>
            {renameId === pk.id ? (
              <form onSubmit={onRenameSubmit} className="mt-3 flex flex-wrap gap-2">
                <input
                  value={renameValue}
                  onChange={(e) => setRenameValue(e.target.value)}
                  maxLength={120}
                  disabled={busy}
                  placeholder="e.g. iPhone · Face ID"
                  className="min-w-[12rem] flex-1 rounded-lg border border-white/10 bg-black/40 px-3 py-2 text-sm text-white outline-none ring-emerald-500/30 focus:ring-2"
                />
                <button
                  type="submit"
                  disabled={busy}
                  className="rounded-lg bg-emerald-500 px-3 py-2 text-xs font-black text-emerald-950 disabled:opacity-50"
                >
                  Save
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => {
                    setRenameId(null);
                    setRenameValue("");
                  }}
                  className="rounded-lg border border-white/15 px-3 py-2 text-xs font-black text-zinc-300"
                >
                  Cancel
                </button>
              </form>
            ) : null}
          </div>
        ))}
      </div>
    </div>
  );
}
