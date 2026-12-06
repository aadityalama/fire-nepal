"use client";

import { Loader2, ShieldCheck } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { TotpChallengeForm } from "@/components/auth/TotpChallengeForm";
import { EncryptionBadge } from "@/components/security/SecurityUi";
import { useProductAuth } from "@/contexts/ProductAuthContext";
import {
  getMfaAssurance,
  listVerifiedTotpFactors,
  mapMfaError,
  sessionIsAal2,
  startTotpEnrollment,
  type TotpEnrollStart,
  type TotpFactorSummary,
  unenrollTotpFactor,
  verifyTotpCode,
} from "@/lib/auth/mfa";

export function TotpMfaSecuritySection() {
  const { authMode } = useProductAuth();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [factors, setFactors] = useState<TotpFactorSummary[]>([]);
  const [aal2, setAal2] = useState(false);
  const [enroll, setEnroll] = useState<TotpEnrollStart | null>(null);
  const [enrollCode, setEnrollCode] = useState("");
  const [msg, setMsg] = useState<{ tone: "ok" | "err" | "info"; text: string } | null>(null);
  const [pendingUnenrollId, setPendingUnenrollId] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    if (authMode !== "supabase") {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [list, aal] = await Promise.all([listVerifiedTotpFactors(), getMfaAssurance()]);
      setFactors(list);
      setAal2(sessionIsAal2(aal));
    } catch (e) {
      setMsg({ tone: "err", text: mapMfaError(e) });
    } finally {
      setLoading(false);
    }
  }, [authMode]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const beginEnroll = useCallback(async () => {
    setBusy(true);
    setMsg(null);
    try {
      const started = await startTotpEnrollment();
      setEnroll(started);
      setEnrollCode("");
    } catch (e) {
      setMsg({ tone: "err", text: mapMfaError(e) });
    } finally {
      setBusy(false);
    }
  }, []);

  const confirmEnroll = useCallback(async () => {
    if (!enroll) return;
    setBusy(true);
    setMsg(null);
    try {
      await verifyTotpCode(enroll.factorId, enrollCode);
      setEnroll(null);
      setEnrollCode("");
      setMsg({
        tone: "ok",
        text: "Authenticator enabled. This session is now AAL2 — required before adding or removing passkeys.",
      });
      await refresh();
    } catch (e) {
      setMsg({ tone: "err", text: mapMfaError(e) });
    } finally {
      setBusy(false);
    }
  }, [enroll, enrollCode, refresh]);

  const requestUnenroll = useCallback(
    async (factorId: string) => {
      setMsg(null);
      if (!aal2) {
        setPendingUnenrollId(factorId);
        return;
      }
      setBusy(true);
      try {
        await unenrollTotpFactor(factorId);
        setMsg({ tone: "ok", text: "Authenticator removed." });
        await refresh();
      } catch (e) {
        setMsg({ tone: "err", text: mapMfaError(e) });
      } finally {
        setBusy(false);
      }
    },
    [aal2, refresh],
  );

  if (authMode !== "supabase") {
    return (
      <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-6 backdrop-blur-xl">
        <h2 className="text-sm font-black uppercase tracking-[0.12em] text-emerald-300/70">Two-factor (2FA)</h2>
        <p className="mt-3 text-sm text-zinc-400">
          Authenticator 2FA requires Supabase cloud authentication.
        </p>
      </div>
    );
  }

  const enabled = factors.length > 0;

  return (
    <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-6 backdrop-blur-xl">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <h2 className="text-sm font-black uppercase tracking-[0.12em] text-emerald-300/70">Two-factor (2FA)</h2>
            <EncryptionBadge>{enabled ? "Enabled" : "Not enabled"}</EncryptionBadge>
            {enabled ? (
              <EncryptionBadge>{aal2 ? "Session AAL2" : "Session AAL1"}</EncryptionBadge>
            ) : null}
          </div>
          <p className="max-w-xl text-sm text-zinc-400">
            Authenticator-app TOTP (separate from passwordless passkeys). Once enabled, Supabase Auth{" "}
            <strong className="font-semibold text-zinc-200">server-enforces AAL2</strong> for passkey registration and
            removal.
          </p>
        </div>
        <ShieldCheck className="hidden h-9 w-9 text-emerald-400/50 sm:block" aria-hidden />
      </div>

      {loading ? (
        <p className="mt-4 inline-flex items-center gap-2 text-xs font-semibold text-zinc-500">
          <Loader2 size={14} className="animate-spin" aria-hidden />
          Checking authenticator status…
        </p>
      ) : null}

      {!loading && !enabled && !enroll ? (
        <button
          type="button"
          disabled={busy}
          onClick={() => void beginEnroll()}
          className="mt-4 w-full rounded-xl bg-gradient-to-r from-emerald-500 to-lime-400 py-3 text-sm font-black text-emerald-950 disabled:opacity-50"
        >
          {busy ? "Starting…" : "Enable authenticator 2FA"}
        </button>
      ) : null}

      {enroll ? (
        <div className="mt-4 space-y-3 rounded-xl border border-emerald-500/20 bg-black/30 p-4">
          <p className="text-sm font-semibold text-white">Scan this QR code with your authenticator app</p>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={enroll.qrCode} alt="Authenticator QR code" className="mx-auto h-44 w-44 rounded-lg bg-white p-2" />
          <p className="break-all text-center text-[11px] font-mono text-zinc-400">Secret: {enroll.secret}</p>
          <label className="block">
            <span className="text-[11px] font-black uppercase tracking-[0.12em] text-emerald-200/45">
              Confirm with 6-digit code
            </span>
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              value={enrollCode}
              onChange={(e) => setEnrollCode(e.target.value)}
              disabled={busy}
              className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-4 py-3 text-sm tracking-[0.2em] text-white outline-none ring-emerald-500/30 focus:ring-2"
              placeholder="000000"
            />
          </label>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void confirmEnroll()}
              className="rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-black text-emerald-950 disabled:opacity-50"
            >
              {busy ? "Verifying…" : "Confirm & enable"}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => {
                setEnroll(null);
                setEnrollCode("");
              }}
              className="rounded-xl border border-white/15 px-4 py-2.5 text-sm font-black text-zinc-300"
            >
              Cancel
            </button>
          </div>
        </div>
      ) : null}

      {enabled ? (
        <div className="mt-4 space-y-2">
          {factors.map((f) => (
            <div
              key={f.id}
              className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/10 bg-black/30 px-4 py-3"
            >
              <div>
                <p className="text-sm font-black text-white">{f.friendlyName || "Authenticator"}</p>
                <p className="text-xs text-zinc-500">Verified factor</p>
              </div>
              <button
                type="button"
                disabled={busy}
                onClick={() => void requestUnenroll(f.id)}
                className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs font-black text-rose-100 disabled:opacity-50"
              >
                Remove
              </button>
            </div>
          ))}
          {!aal2 ? (
            <p className="text-xs font-semibold text-amber-200/80">
              This session is AAL1. Verify a code below before removing 2FA or managing passkeys.
            </p>
          ) : null}
        </div>
      ) : null}

      {pendingUnenrollId ? (
        <div className="mt-4">
          <TotpChallengeForm
            title="Verify authenticator to remove 2FA"
            submitLabel="Confirm removal"
            disabled={busy}
            onCancel={() => setPendingUnenrollId(null)}
            onVerified={async () => {
              const id = pendingUnenrollId;
              setPendingUnenrollId(null);
              setAal2(true);
              if (!id) return;
              setBusy(true);
              try {
                await unenrollTotpFactor(id);
                setMsg({ tone: "ok", text: "Authenticator removed." });
                await refresh();
              } catch (e) {
                setMsg({ tone: "err", text: mapMfaError(e) });
              } finally {
                setBusy(false);
              }
            }}
          />
        </div>
      ) : null}

      {enabled && !aal2 && !pendingUnenrollId ? (
        <div className="mt-4">
          <TotpChallengeForm
            title="Upgrade this session to AAL2"
            submitLabel="Verify session"
            disabled={busy}
            onVerified={async () => {
              setAal2(true);
              setMsg({ tone: "ok", text: "Session upgraded to AAL2." });
              await refresh();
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
    </div>
  );
}
