"use client";

import { useState, type FormEvent } from "react";
import { challengeAndVerifyPrimaryTotp, mapMfaError } from "@/lib/auth/mfa";

type TotpChallengeFormProps = {
  title?: string;
  submitLabel?: string;
  onVerified: () => void | Promise<void>;
  onCancel?: () => void;
  disabled?: boolean;
};

export function TotpChallengeForm({
  title = "Enter authenticator code",
  submitLabel = "Verify",
  onVerified,
  onCancel,
  disabled,
}: TotpChallengeFormProps) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy || disabled) return;
    setBusy(true);
    setError(null);
    try {
      await challengeAndVerifyPrimaryTotp(code);
      setCode("");
      await onVerified();
    } catch (err) {
      setError(mapMfaError(err));
    } finally {
      setBusy(false);
    }
  }

  return (
    <form onSubmit={onSubmit} className="space-y-3 rounded-xl border border-white/10 bg-black/35 p-4">
      <p className="text-sm font-semibold text-white">{title}</p>
      <label className="block">
        <span className="text-[11px] font-black uppercase tracking-[0.12em] text-emerald-200/45">
          6-digit code
        </span>
        <input
          inputMode="numeric"
          autoComplete="one-time-code"
          pattern="[0-9 ]*"
          maxLength={8}
          value={code}
          onChange={(e) => setCode(e.target.value)}
          disabled={busy || disabled}
          className="mt-1 w-full rounded-xl border border-white/10 bg-black/40 px-4 py-3 text-sm tracking-[0.2em] text-white outline-none ring-emerald-500/30 focus:ring-2"
          placeholder="000000"
          required
        />
      </label>
      {error ? (
        <p role="alert" className="text-sm font-semibold text-rose-300">
          {error}
        </p>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={busy || disabled}
          className="rounded-xl bg-emerald-500 px-4 py-2.5 text-sm font-black text-emerald-950 disabled:opacity-50"
        >
          {busy ? "Verifying…" : submitLabel}
        </button>
        {onCancel ? (
          <button
            type="button"
            disabled={busy}
            onClick={onCancel}
            className="rounded-xl border border-white/15 bg-white/5 px-4 py-2.5 text-sm font-black text-zinc-300"
          >
            Cancel
          </button>
        ) : null}
      </div>
    </form>
  );
}
