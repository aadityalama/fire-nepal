"use client";

import type { PasskeyListItem } from "@supabase/supabase-js";
import { Fingerprint, KeyRound, Loader2, Pencil, Plus, ShieldAlert, Trash2 } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { TotpChallengeForm } from "@/components/auth/TotpChallengeForm";
import { EncryptionBadge } from "@/components/security/SecurityUi";
import { useProductAuth } from "@/contexts/ProductAuthContext";
import { isEmailAllowedForPasskeyManagement, isPasskeyAllowlistActive } from "@/lib/auth/passkey-allowlist";
import { resolvePasskeyCapability, type PasskeyCapability } from "@/lib/auth/passkey-capability";
import { isPasskeyUserCancellation, mapPasskeyError } from "@/lib/auth/passkey-errors";
import {
  FIRE_PASSKEY_RP_ID_DEDICATED_STAGING,
  FIRE_PASSKEY_RP_ID_PRODUCTION,
  expectedWebAuthnRpIdForHostname,
  isPasskeysFeatureEnabled,
} from "@/lib/auth/passkeys-config";
import { PASSKEY_AAL_LIMITATION } from "@/lib/auth/passkey-session-assurance";
import {
  getMfaAssurance,
  hasVerifiedTotpFactor,
  mapMfaError,
  sessionIsAal2,
} from "@/lib/auth/mfa";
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

type PendingAction = { type: "register" } | { type: "remove"; passkeyId: string } | null;

export function PasskeysSecuritySection() {
  const { user, authMode } = useProductAuth();
  const featureOn = isPasskeysFeatureEnabled();
  const allowlistActive = isPasskeyAllowlistActive();
  const allowlisted = isEmailAllowedForPasskeyManagement(user?.email);
  const [capability, setCapability] = useState<PasskeyCapability | null>(null);
  const [passkeys, setPasskeys] = useState<PasskeyListItem[]>([]);
  const [loadingList, setLoadingList] = useState(false);
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<{ tone: "ok" | "err" | "info"; text: string } | null>(null);
  const [mfaReady, setMfaReady] = useState(false);
  const [aal2, setAal2] = useState(false);
  const [pageHostname, setPageHostname] = useState<string | null>(null);
  const [securityLoading, setSecurityLoading] = useState(true);
  const [pending, setPending] = useState<PendingAction>(null);
  const [renameId, setRenameId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

  const enabled = passkeys.length > 0;
  const rpHint = pageHostname ? expectedWebAuthnRpIdForHostname(pageHostname) : null;

  useEffect(() => {
    setPageHostname(window.location.hostname);
  }, []);

  const refreshSecurityState = useCallback(async () => {
    if (authMode !== "supabase") {
      setSecurityLoading(false);
      return;
    }
    setSecurityLoading(true);
    try {
      const [hasMfa, aal] = await Promise.all([hasVerifiedTotpFactor(), getMfaAssurance()]);
      setMfaReady(hasMfa);
      setAal2(sessionIsAal2(aal));
    } catch (e) {
      setMsg({ tone: "err", text: mapMfaError(e) });
    } finally {
      setSecurityLoading(false);
    }
  }, [authMode]);

  const refreshList = useCallback(async () => {
    if (!featureOn || authMode !== "supabase" || !allowlisted) return;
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
  }, [featureOn, authMode, allowlisted]);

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
    if (!user || authMode !== "supabase") return;
    let cancelled = false;
    // Defer so setState inside refresh* is not synchronous in the effect body.
    queueMicrotask(() => {
      if (!cancelled) void refreshSecurityState();
    });
    return () => {
      cancelled = true;
    };
  }, [user, authMode, refreshSecurityState]);

  useEffect(() => {
    if (!featureOn || authMode !== "supabase" || !user || !allowlisted) return;
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) void refreshList();
    });
    return () => {
      cancelled = true;
    };
  }, [featureOn, authMode, user, allowlisted, refreshList]);

  const runRegister = useCallback(async () => {
    if (!isEmailAllowedForPasskeyManagement(user?.email)) {
      setMsg({
        tone: "err",
        text: "Passkey registration is restricted to authorized test accounts during controlled testing.",
      });
      setPending(null);
      return;
    }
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
      setPending(null);
    }
  }, [refreshList, user?.email]);

  const runRemove = useCallback(
    async (passkeyId: string) => {
      if (!isEmailAllowedForPasskeyManagement(user?.email)) {
        setMsg({
          tone: "err",
          text: "Passkey management is restricted to authorized test accounts during controlled testing.",
        });
        setPending(null);
        return;
      }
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
        setPending(null);
      }
    },
    [refreshList, user?.email],
  );

  const ensureAal2Then = useCallback(
    (action: PendingAction) => {
      setMsg(null);
      if (!mfaReady) {
        setMsg({
          tone: "err",
          text: "Enable authenticator 2FA first. Supabase Auth only server-enforces AAL2 for passkey changes after MFA is enrolled.",
        });
        return;
      }
      if (aal2) {
        if (action?.type === "register") void runRegister();
        if (action?.type === "remove") void runRemove(action.passkeyId);
        return;
      }
      setPending(action);
    },
    [mfaReady, aal2, runRegister, runRemove],
  );

  const beginRegister = useCallback(() => {
    if (!capability?.webAuthnSupported) {
      setMsg({
        tone: "err",
        text: "This browser does not support passkeys. Try Safari, Chrome, or Edge on a supported device.",
      });
      return;
    }
    ensureAal2Then({ type: "register" });
  }, [capability?.webAuthnSupported, ensureAal2Then]);

  const beginRemove = useCallback(
    (passkeyId: string) => {
      ensureAal2Then({ type: "remove", passkeyId });
    },
    [ensureAal2Then],
  );

  const onRenameSubmit = useCallback(
    async (e: FormEvent) => {
      e.preventDefault();
      if (!renameId || busy) return;
      if (!isEmailAllowedForPasskeyManagement(user?.email)) {
        setMsg({
          tone: "err",
          text: "Passkey management is restricted to authorized test accounts during controlled testing.",
        });
        return;
      }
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
    [renameId, renameValue, busy, refreshList, user?.email],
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
              Passwordless sign-in with Face ID, Touch ID, fingerprint, Windows Hello, or a security key. Disabled by{" "}
              <code className="rounded bg-black/40 px-1.5 py-0.5 text-[11px] text-emerald-200/80">
                NEXT_PUBLIC_FIRE_PASSKEYS_ENABLED
              </code>{" "}
              until staging Auth Passkeys + MFA AAL2 checks are approved. Production stays off.
            </p>
          </div>
          <EncryptionBadge>Flag off</EncryptionBadge>
        </div>
        <p className="mt-4 text-xs leading-relaxed text-zinc-500">
          Prerequisite: enable authenticator 2FA so Auth can enforce AAL2 on passkey register/remove. FIRE Nepal never
          receives Face ID or fingerprint images.
        </p>
      </div>
    );
  }

  if (authMode !== "supabase") {
    return (
      <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-6 backdrop-blur-xl">
        <h2 className="text-sm font-black uppercase tracking-[0.12em] text-emerald-300/70">Face ID &amp; Passkeys</h2>
        <p className="mt-3 text-sm text-zinc-400">Passkeys require Supabase cloud authentication.</p>
      </div>
    );
  }

  if (allowlistActive && !allowlisted) {
    return (
      <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-6 backdrop-blur-xl">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-sm font-black uppercase tracking-[0.12em] text-emerald-300/70">
              Face ID &amp; Passkeys
            </h2>
            <p className="mt-3 max-w-2xl text-sm text-zinc-400">
              Experimental Face ID / passkey management is limited to authorized test accounts. Your account continues
              to use email and password (and authenticator 2FA if enabled). No action is required.
            </p>
          </div>
          <EncryptionBadge>Not available</EncryptionBadge>
        </div>
        <p className="mt-4 text-xs leading-relaxed text-zinc-500">
          App allowlists do not change Supabase Auth project settings. Password login, sessions, and MFA remain
          unchanged for all users.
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
            {mfaReady ? <EncryptionBadge>{aal2 ? "AAL2 ready" : "Needs AAL2"}</EncryptionBadge> : null}
          </div>
          <p className="max-w-2xl text-sm leading-relaxed text-emerald-50/70">
            Passwordless sign-in using device biometrics or a synced passkey. FIRE Nepal never receives Face ID,
            fingerprint images, or device PINs — only public keys verified by Supabase Auth. Prefer the on-device
            Face ID / platform passkey; QR and security-key choices stay available as OS fallbacks.
          </p>
          {rpHint ? (
            <p className="mt-2 max-w-2xl text-[11px] leading-relaxed text-emerald-100/45">
              Native picker shows Auth RP ID{" "}
              <code className="text-emerald-200/70">{rpHint.expectedRpId}</code>
              {pageHostname === FIRE_PASSKEY_RP_ID_DEDICATED_STAGING
                ? ` (dedicated staging). If iOS still shows ${FIRE_PASSKEY_RP_ID_PRODUCTION}, update staging Auth Passkeys RP ID and re-register.`
                : ` (production Auth uses ${FIRE_PASSKEY_RP_ID_PRODUCTION}).`}
            </p>
          ) : null}
        </div>
        <Fingerprint className="hidden h-10 w-10 shrink-0 text-emerald-400/50 sm:block" aria-hidden />
      </div>

      <div
        role="note"
        className="mt-4 flex gap-2 rounded-xl border border-amber-400/25 bg-amber-500/10 px-3 py-3 text-xs leading-relaxed text-amber-50/90"
      >
        <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-300" aria-hidden />
        <span>
          Adding or removing a passkey requires a verified authenticator and an <strong className="font-black">AAL2</strong>{" "}
          session. Supabase Auth rejects AAL1 passkey register/delete once MFA is enrolled.{" "}
          {PASSKEY_AAL_LIMITATION.passkeySessionIsAal1} {PASSKEY_AAL_LIMITATION.totpStillRequiredWhenMfaEnrolled} App
          allowlists hide management for non-test accounts but do <em>not</em> isolate Auth APIs. Residual risk: if Auth
          Passkeys are enabled on this shared project, accounts <em>without</em> MFA can still be targeted via direct Auth
          API — keep Auth Passkeys off until you accept that residual or Auth adds a non-MFA gate.
        </span>
      </div>

      {securityLoading ? (
        <p className="mt-4 inline-flex items-center gap-2 text-xs font-semibold text-zinc-500">
          <Loader2 size={14} className="animate-spin" aria-hidden />
          Checking MFA / AAL…
        </p>
      ) : null}

      {!securityLoading && !mfaReady ? (
        <div className="mt-4 rounded-xl border border-white/10 bg-black/30 px-4 py-3 text-sm text-zinc-300">
          Enable <strong className="text-white">Two-factor (2FA)</strong> above first. That enrolls MFA so Auth can
          enforce AAL2 for passkey changes.{" "}
          <Link href="#totp-mfa" className="font-black text-emerald-300 hover:text-white">
            Go to 2FA
          </Link>
        </div>
      ) : null}

      <div className="mt-5 flex flex-wrap items-center gap-3">
        <button
          type="button"
          disabled={busy || !capability?.webAuthnSupported || !mfaReady}
          onClick={() => beginRegister()}
          className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-lime-400 px-4 py-2.5 text-sm font-black text-emerald-950 shadow-lg shadow-emerald-500/20 transition enabled:hover:-translate-y-0.5 disabled:opacity-50"
        >
          {busy && !pending ? (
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

      {pending ? (
        <div className="mt-5">
          <TotpChallengeForm
            title={
              pending.type === "register"
                ? "Verify authenticator (AAL2) to register a passkey"
                : "Verify authenticator (AAL2) to remove this passkey"
            }
            submitLabel="Verify & continue"
            disabled={busy}
            onCancel={() => setPending(null)}
            onVerified={async () => {
              setAal2(true);
              const action = pending;
              setPending(null);
              if (action?.type === "register") await runRegister();
              if (action?.type === "remove") await runRemove(action.passkeyId);
            }}
          />
        </div>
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
          <div key={pk.id} className="rounded-xl border border-white/10 bg-black/30 px-4 py-3">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate text-sm font-black text-white">{pk.friendly_name?.trim() || "Passkey"}</p>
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
                  disabled={busy || !mfaReady}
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
