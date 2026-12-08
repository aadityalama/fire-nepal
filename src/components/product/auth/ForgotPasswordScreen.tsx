"use client";

import { ArrowRight, KeyRound } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { AuthGlassShell } from "@/components/product/auth/AuthGlassShell";
import {
  PASSWORD_RECOVERY_GENERIC_OK,
  PASSWORD_RECOVERY_OTP_TARGET_MINUTES,
  PASSWORD_RECOVERY_RESEND_COOLDOWN_SEC,
  isValidRecoveryEmail,
} from "@/lib/auth/password-recovery";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { FORM_MESSAGES } from "@/lib/ux/form-messages";

export function ForgotPasswordScreen() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const errorId = useId();

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    const trimmed = email.trim().toLowerCase();
    if (!isValidRecoveryEmail(trimmed)) {
      setError(FORM_MESSAGES.emailInvalid);
      return;
    }
    setBusy(true);
    try {
      if (isSupabaseConfigured()) {
        const r = await fetch("/api/auth/request-password-reset", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email: trimmed }),
        });
        const j = (await r.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          expiresInMinutes?: number;
          resendAfterSec?: number;
        };
        if (!r.ok) {
          setError(j.error ?? "Could not start password reset. Please try again.");
          return;
        }
        const expiresInMinutes = j.expiresInMinutes ?? PASSWORD_RECOVERY_OTP_TARGET_MINUTES;
        const resendAfterSec = j.resendAfterSec ?? PASSWORD_RECOVERY_RESEND_COOLDOWN_SEC;
        const q = new URLSearchParams({
          email: trimmed,
          step: "verify",
          expiresInMinutes: String(expiresInMinutes),
          resendAfterSec: String(resendAfterSec),
        });
        router.push(`/reset-password?${q.toString()}`);
        return;
      }

      const r = await fetch("/api/auth/forgot-password", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email: trimmed }),
      });
      const j = (await r.json().catch(() => ({}))) as {
        ok?: boolean;
        expiresAt?: number;
        devCode?: string;
        error?: string;
      };
      if (!r.ok) {
        setError(j.error ?? "Could not send reset instructions. Please try again.");
        return;
      }
      if (typeof j.expiresAt === "number") {
        const q = new URLSearchParams({
          email: trimmed,
          expiresAt: String(j.expiresAt),
          step: "verify",
          provider: "legacy",
        });
        if (j.devCode) {
          sessionStorage.setItem(`fn_dev_reset_${trimmed}`, j.devCode);
        }
        router.push(`/reset-password?${q.toString()}`);
        return;
      }
      // Generic OK without OTP window (unknown account) — stay with confirmation.
      router.push(`/reset-password?email=${encodeURIComponent(trimmed)}&step=verify&provider=legacy`);
    } catch {
      setError(FORM_MESSAGES.network);
    } finally {
      setBusy(false);
    }
  }

  return (
    <AuthGlassShell>
      <div className="rounded-[1.5rem] border border-emerald-400/18 bg-white/[0.04] p-6 shadow-[0_24px_80px_rgba(0,0,0,0.45)] backdrop-blur-2xl sm:p-8">
        <div className="flex items-start gap-3">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-emerald-400/25 to-lime-400/15 text-emerald-200 ring-1 ring-emerald-400/25 motion-safe:animate-[pulse_3s_ease-in-out_infinite]">
            <KeyRound size={24} />
          </span>
          <div>
            <h1 className="text-2xl font-black tracking-tight text-white sm:text-3xl">Forgot password</h1>
            <p className="mt-1.5 text-sm font-medium leading-relaxed text-emerald-100/65">
              Enter the email you used for FIRE Nepal. We will send a six-digit verification code and a secure reset
              link.
            </p>
          </div>
        </div>

        <form className="mt-8 space-y-4" onSubmit={onSubmit} aria-busy={busy}>
          <label className="block">
            <span className="mb-1.5 block text-[11px] font-black uppercase tracking-[0.12em] text-emerald-200/55">
              Email
            </span>
            <input
              type="email"
              required
              autoComplete="email"
              inputMode="email"
              enterKeyHint="go"
              value={email}
              onChange={(e) => {
                setEmail(e.target.value);
                if (error) setError(null);
              }}
              disabled={busy}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
              className="w-full rounded-xl border border-white/10 bg-black/35 px-4 py-3 text-sm font-semibold text-white outline-none ring-emerald-400/30 placeholder:text-zinc-600 focus:ring-2"
              placeholder="you@company.com"
            />
            <span className="mt-1.5 block text-[11px] font-semibold text-emerald-200/40">
              Use the same email you signed up with. For privacy, we always show the same next step.
            </span>
          </label>
          {error ? (
            <p id={errorId} role="alert" aria-live="assertive" className="text-sm font-semibold text-rose-300">
              {error}
            </p>
          ) : null}
          <button
            type="submit"
            disabled={busy}
            aria-busy={busy}
            className="group flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-lime-400 px-4 py-3 text-sm font-black text-emerald-950 shadow-lg shadow-emerald-500/25 transition enabled:hover:-translate-y-0.5 disabled:opacity-50"
          >
            {busy ? (
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-emerald-950/30 border-t-emerald-950" aria-hidden />
            ) : null}
            {busy ? "Sending…" : "Send Verification Code"}
            {!busy ? <ArrowRight size={18} className="transition group-hover:translate-x-0.5" /> : null}
          </button>
          <p className="text-[11px] font-semibold leading-relaxed text-emerald-200/35">{PASSWORD_RECOVERY_GENERIC_OK}</p>
        </form>

        <p className="mt-8 text-center text-sm font-semibold text-zinc-500">
          Remember your password?{" "}
          <Link href="/login" className="font-black text-emerald-300 hover:text-white">
            Sign in
          </Link>
        </p>
      </div>
    </AuthGlassShell>
  );
}
