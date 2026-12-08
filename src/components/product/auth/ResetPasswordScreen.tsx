"use client";

import { ArrowRight, CheckCircle2, Eye, EyeOff, KeyRound, RefreshCw } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import {
  useCallback,
  useEffect,
  useId,
  useState,
  startTransition,
  type FormEvent,
} from "react";
import { AuthGlassShell } from "@/components/product/auth/AuthGlassShell";
import { OtpSixDigitInput } from "@/components/product/auth/OtpSixDigitInput";
import { PasswordStrengthMeter } from "@/components/product/auth/PasswordStrengthMeter";
import {
  PASSWORD_RECOVERY_GENERIC_OK,
  PASSWORD_RECOVERY_OTP_TARGET_MINUTES,
  PASSWORD_RECOVERY_RESEND_COOLDOWN_SEC,
  isValidRecoveryEmail,
} from "@/lib/auth/password-recovery";
import { clearProductAuthSession } from "@/lib/product-auth-storage";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser-client";
import { FORM_MESSAGES } from "@/lib/ux/form-messages";

type Step = "verify" | "password" | "success";

function useResendCooldown(initialSec: number) {
  const [remaining, setRemaining] = useState(Math.max(0, initialSec));
  useEffect(() => {
    if (remaining <= 0) return;
    const t = setInterval(() => setRemaining((s) => Math.max(0, s - 1)), 1000);
    return () => clearInterval(t);
  }, [remaining]);
  const restart = useCallback((sec: number) => setRemaining(Math.max(0, sec)), []);
  return { remaining, restart };
}

export function ResetPasswordScreen() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const emailRaw = searchParams.get("email") ?? "";
  const mode = searchParams.get("mode");
  const stepParam = searchParams.get("step");
  const provider = searchParams.get("provider");
  const expiresParam = searchParams.get("expiresAt");
  const expiresInParam = searchParams.get("expiresInMinutes");
  const resendParam = searchParams.get("resendAfterSec");
  const initialExpires = expiresParam ? Number(expiresParam) : NaN;
  const expiresInMinutes = Number(expiresInParam) || PASSWORD_RECOVERY_OTP_TARGET_MINUTES;
  const initialResend = Number(resendParam) || PASSWORD_RECOVERY_RESEND_COOLDOWN_SEC;

  const email = emailRaw.trim().toLowerCase();
  const isLegacy = provider === "legacy" || (!isSupabaseConfigured() && Boolean(email));
  const isSupabaseFlow = isSupabaseConfigured() && !isLegacy;

  const [step, setStep] = useState<Step>(() => {
    if (mode === "set") return "password";
    if (stepParam === "password") return "password";
    if (stepParam === "success") return "success";
    return "verify";
  });
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [resendBusy, setResendBusy] = useState(false);
  const [sessionReady, setSessionReady] = useState(mode === "set" ? false : step !== "password");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [devHint, setDevHint] = useState<string | null>(null);
  const [expiresAt, setExpiresAt] = useState<number | null>(
    Number.isFinite(initialExpires) ? initialExpires : null,
  );
  const errorId = useId();
  const { remaining: resendRemaining, restart: restartResend } = useResendCooldown(initialResend);

  useEffect(() => {
    if (typeof window === "undefined" || !email) return;
    const stored = sessionStorage.getItem(`fn_dev_reset_${email}`);
    if (stored) startTransition(() => setDevHint(stored));
  }, [email]);

  // Email-link recovery: session established by /auth/callback → mode=set
  useEffect(() => {
    if (!isSupabaseFlow || mode !== "set") {
      startTransition(() => setSessionReady(true));
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const sb = getSupabaseBrowserClient();
        const { data } = await sb.auth.getUser();
        if (cancelled) return;
        if (data.user) {
          startTransition(() => {
            setStep("password");
            setSessionReady(true);
            setNotice("Secure link verified. Choose a new password.");
          });
        } else {
          startTransition(() => {
            setSessionReady(true);
            setError("Your reset link is invalid or expired. Request a new verification code.");
            setStep("verify");
          });
        }
      } catch {
        if (!cancelled) {
          startTransition(() => {
            setSessionReady(true);
            setError("Could not verify your reset session. Request a new code.");
            setStep("verify");
          });
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isSupabaseFlow, mode]);

  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    if (expiresAt == null) return;
    const t = setInterval(() => setNowMs(Date.now()), 1000);
    return () => clearInterval(t);
  }, [expiresAt]);
  const otpExpired = expiresAt != null && nowMs > expiresAt;

  async function onVerify(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    setNotice(null);
    const digits = code.replace(/\D/g, "");
    if (digits.length !== 6) {
      setError("Enter the full 6-digit verification code.");
      return;
    }
    if (otpExpired) {
      setError("This verification code has expired. Request a new code.");
      return;
    }
    setBusy(true);
    try {
      if (isSupabaseFlow) {
        const r = await fetch("/api/auth/verify-recovery-otp", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email, code: digits }),
        });
        const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string; code?: string };
        if (!r.ok) {
          setError(j.error ?? "Invalid or expired verification code.");
          return;
        }
        setStep("password");
        setNotice("Code verified. Choose a new password.");
        return;
      }

      // Legacy: OTP is confirmed together with password on /api/auth/reset-password.
      setStep("password");
      setNotice("Continue to choose a new password. Your code will be confirmed when you save.");
    } catch {
      setError(FORM_MESSAGES.network);
    } finally {
      setBusy(false);
    }
  }

  async function onSetPassword(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setError(null);
    if (password.length < 6) {
      setError(FORM_MESSAGES.passwordTooShort);
      return;
    }
    if (password !== confirmPassword) {
      setError(FORM_MESSAGES.passwordsMismatch);
      return;
    }
    setBusy(true);
    try {
      if (isSupabaseFlow) {
        const r = await fetch("/api/auth/complete-password-reset", {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ password, confirmPassword }),
        });
        const j = (await r.json().catch(() => ({}))) as { ok?: boolean; error?: string; code?: string };
        if (!r.ok) {
          setError(j.error ?? "Could not update password.");
          if (j.code === "unauthorized") setStep("verify");
          return;
        }
        clearProductAuthSession();
        setStep("success");
        return;
      }

      const digits = code.replace(/\D/g, "");
      if (digits.length !== 6) {
        setError("Enter the 6-digit code from your email.");
        setStep("verify");
        return;
      }
      const r = await fetch("/api/auth/reset-password", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          email,
          code: digits,
          password,
          confirmPassword,
        }),
      });
      if (!r.ok) {
        const j = (await r.json().catch(() => ({}))) as { error?: string };
        setError(j.error ?? "Could not reset password. Check the code and try again.");
        return;
      }
      sessionStorage.removeItem(`fn_dev_reset_${email}`);
      clearProductAuthSession();
      setStep("success");
    } catch {
      setError(FORM_MESSAGES.network);
    } finally {
      setBusy(false);
    }
  }

  const onResend = useCallback(async () => {
    if (resendBusy || resendRemaining > 0) return;
    setError(null);
    setNotice(null);
    setResendBusy(true);
    try {
      if (isSupabaseFlow) {
        const r = await fetch("/api/auth/request-password-reset", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ email }),
        });
        const j = (await r.json().catch(() => ({}))) as {
          ok?: boolean;
          error?: string;
          resendAfterSec?: number;
        };
        if (!r.ok) {
          setError(j.error ?? "Could not resend the code.");
          return;
        }
        restartResend(j.resendAfterSec ?? PASSWORD_RECOVERY_RESEND_COOLDOWN_SEC);
        setCode("");
        setNotice("If an account exists for that address, a new code was sent. Check inbox and spam.");
        return;
      }

      const r = await fetch("/api/auth/forgot-password", {
        method: "POST",
        credentials: "include",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email }),
      });
      const j = (await r.json().catch(() => ({}))) as {
        ok?: boolean;
        expiresAt?: number;
        devCode?: string;
        error?: string;
      };
      if (!r.ok) {
        setError(j.error ?? "Could not resend the code.");
        return;
      }
      if (typeof j.expiresAt === "number") setExpiresAt(j.expiresAt);
      if (j.devCode) {
        sessionStorage.setItem(`fn_dev_reset_${email}`, j.devCode);
        setDevHint(j.devCode);
      }
      restartResend(PASSWORD_RECOVERY_RESEND_COOLDOWN_SEC);
      setCode("");
      setNotice("A new code was sent. It may take up to a minute to arrive.");
    } catch {
      setError(FORM_MESSAGES.network);
    } finally {
      setResendBusy(false);
    }
  }, [email, isSupabaseFlow, resendBusy, resendRemaining, restartResend]);

  useEffect(() => {
    if (step !== "success") return;
    const t = setTimeout(() => router.replace("/login?reset=1"), 3200);
    return () => clearTimeout(t);
  }, [step, router]);

  if (mode === "set" && isSupabaseFlow && !sessionReady) {
    return (
      <AuthGlassShell>
        <div className="rounded-[1.5rem] border border-emerald-400/18 bg-white/[0.04] p-8 text-center shadow-[0_24px_80px_rgba(0,0,0,0.45)] backdrop-blur-2xl">
          <div className="mx-auto h-10 w-10 animate-spin rounded-full border-2 border-emerald-400/30 border-t-emerald-400" aria-hidden />
          <p className="mt-4 text-sm font-semibold text-emerald-100/80">Verifying your secure reset link…</p>
        </div>
      </AuthGlassShell>
    );
  }

  if (step !== "success" && step !== "password" && (!email || !isValidRecoveryEmail(email)) && mode !== "set") {
    return (
      <AuthGlassShell>
        <div className="rounded-[1.5rem] border border-emerald-400/18 bg-white/[0.04] p-8 text-center shadow-[0_24px_80px_rgba(0,0,0,0.45)] backdrop-blur-2xl">
          <p className="text-sm font-semibold text-emerald-100/80">Start from forgot password to receive a verification code.</p>
          <Link
            href="/forgot-password"
            className="mt-6 inline-flex items-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-lime-400 px-5 py-3 text-sm font-black text-emerald-950 shadow-lg"
          >
            Forgot password <ArrowRight size={16} />
          </Link>
        </div>
      </AuthGlassShell>
    );
  }

  if (step === "success") {
    return (
      <AuthGlassShell>
        <div className="rounded-[1.5rem] border border-emerald-400/18 bg-white/[0.04] p-6 text-center shadow-[0_24px_80px_rgba(0,0,0,0.45)] backdrop-blur-2xl sm:p-8 motion-safe:animate-fade-up">
          <span className="mx-auto grid h-14 w-14 place-items-center rounded-2xl bg-gradient-to-br from-emerald-400/30 to-lime-400/20 text-emerald-200 ring-1 ring-emerald-400/30">
            <CheckCircle2 size={28} />
          </span>
          <h1 className="mt-5 text-2xl font-black tracking-tight text-white sm:text-3xl">Password Reset Successful</h1>
          <p className="mt-2 text-sm font-medium leading-relaxed text-emerald-100/65">
            Your password was updated and existing sessions were signed out. Sign in with your new password. MFA and
            passkey settings are unchanged.
          </p>
          <Link
            href="/login?reset=1"
            className="mt-8 inline-flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-lime-400 px-4 py-3 text-sm font-black text-emerald-950 shadow-lg shadow-emerald-500/25"
          >
            Continue to sign in <ArrowRight size={18} />
          </Link>
        </div>
      </AuthGlassShell>
    );
  }

  if (step === "password") {
    return (
      <AuthGlassShell>
        <div className="rounded-[1.5rem] border border-emerald-400/18 bg-white/[0.04] p-6 shadow-[0_24px_80px_rgba(0,0,0,0.45)] backdrop-blur-2xl sm:p-8">
          <div className="flex items-start gap-3">
            <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-emerald-400/25 to-lime-400/15 text-emerald-200 ring-1 ring-emerald-400/25">
              <KeyRound size={24} />
            </span>
            <div>
              <h1 className="text-2xl font-black tracking-tight text-white sm:text-3xl">Create new password</h1>
              <p className="mt-1.5 text-sm font-medium leading-relaxed text-emerald-100/65">
                Choose a strong password for your FIRE Nepal account
                {email ? (
                  <>
                    {" "}
                    (<span className="font-bold text-emerald-200/90">{email}</span>)
                  </>
                ) : null}
                .
              </p>
            </div>
          </div>

          {notice ? (
            <p role="status" aria-live="polite" className="mt-5 text-sm font-semibold text-emerald-200/85">
              {notice}
            </p>
          ) : null}

          <form className="mt-8 space-y-4" onSubmit={onSetPassword} aria-busy={busy}>
            <label className="block">
              <span className="mb-1.5 block text-[11px] font-black uppercase tracking-[0.12em] text-emerald-200/55">
                New password
              </span>
              <div className="relative">
                <input
                  type={showPassword ? "text" : "password"}
                  autoComplete="new-password"
                  value={password}
                  onChange={(e) => {
                    setPassword(e.target.value);
                    if (error) setError(null);
                  }}
                  disabled={busy}
                  className="w-full rounded-xl border border-white/10 bg-black/35 px-4 py-3 pr-12 text-sm font-semibold text-white outline-none ring-emerald-400/30 focus:ring-2"
                  placeholder="At least 6 characters"
                  required
                  minLength={6}
                />
                <button
                  type="button"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-emerald-200/50 hover:text-emerald-100"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "Hide password" : "Show password"}
                >
                  {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </label>
            <PasswordStrengthMeter password={password} />
            <label className="block">
              <span className="mb-1.5 block text-[11px] font-black uppercase tracking-[0.12em] text-emerald-200/55">
                Confirm password
              </span>
              <div className="relative">
                <input
                  type={showConfirm ? "text" : "password"}
                  autoComplete="new-password"
                  value={confirmPassword}
                  onChange={(e) => {
                    setConfirmPassword(e.target.value);
                    if (error) setError(null);
                  }}
                  disabled={busy}
                  enterKeyHint="go"
                  className="w-full rounded-xl border border-white/10 bg-black/35 px-4 py-3 pr-12 text-sm font-semibold text-white outline-none ring-emerald-400/30 focus:ring-2"
                  placeholder="Re-enter the same password"
                  required
                  minLength={6}
                />
                <button
                  type="button"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-emerald-200/50 hover:text-emerald-100"
                  onClick={() => setShowConfirm((v) => !v)}
                  aria-label={showConfirm ? "Hide confirm password" : "Show confirm password"}
                >
                  {showConfirm ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
            </label>
            {confirmPassword && password !== confirmPassword ? (
              <p role="alert" className="text-sm font-semibold text-rose-300">
                {FORM_MESSAGES.passwordsMismatch}
              </p>
            ) : null}
            {error ? (
              <p id={errorId} role="alert" aria-live="assertive" className="text-sm font-semibold text-rose-300">
                {error}
              </p>
            ) : null}
            <button
              type="submit"
              disabled={busy || password.length < 6 || password !== confirmPassword}
              aria-busy={busy}
              className="group flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-lime-400 px-4 py-3 text-sm font-black text-emerald-950 shadow-lg shadow-emerald-500/25 transition enabled:hover:-translate-y-0.5 disabled:opacity-50"
            >
              {busy ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-emerald-950/30 border-t-emerald-950" aria-hidden />
              ) : null}
              {busy ? "Saving…" : "Update password"}
              {!busy ? <ArrowRight size={18} className="transition group-hover:translate-x-0.5" /> : null}
            </button>
          </form>

          <p className="mt-8 text-center text-sm font-semibold text-zinc-500">
            <Link href="/forgot-password" className="font-black text-emerald-300 hover:text-white">
              Start over
            </Link>
            {" · "}
            <Link href="/login" className="font-black text-emerald-300 hover:text-white">
              Sign in
            </Link>
          </p>
        </div>
      </AuthGlassShell>
    );
  }

  // step === verify
  return (
    <AuthGlassShell>
      <div className="rounded-[1.5rem] border border-emerald-400/18 bg-white/[0.04] p-6 shadow-[0_24px_80px_rgba(0,0,0,0.45)] backdrop-blur-2xl sm:p-8">
        <div className="flex items-start gap-3">
          <span className="grid h-12 w-12 shrink-0 place-items-center rounded-2xl bg-gradient-to-br from-emerald-400/25 to-lime-400/15 text-emerald-200 ring-1 ring-emerald-400/25">
            <KeyRound size={24} />
          </span>
          <div>
            <h1 className="text-2xl font-black tracking-tight text-white sm:text-3xl">Verify recovery code</h1>
            <p className="mt-1.5 text-sm font-medium leading-relaxed text-emerald-100/65">
              {PASSWORD_RECOVERY_GENERIC_OK} Enter the six-digit code for{" "}
              <span className="font-bold text-emerald-200/90">{email}</span>, or open the secure link in the same
              email.
            </p>
          </div>
        </div>

        <div className="mt-5 rounded-xl border border-white/10 bg-black/30 px-4 py-3 text-[11px] font-semibold text-emerald-200/45">
          Codes typically expire in about {expiresInMinutes} minutes when Auth OTP expiration is configured for that
          window. Invalid, expired, or previously used codes are rejected.
        </div>

        {devHint ? (
          <div className="mt-5 rounded-xl border border-amber-400/30 bg-amber-500/10 px-4 py-3 text-xs font-semibold text-amber-100">
            <span className="font-black uppercase tracking-wider text-amber-200/90">Development</span>
            <p className="mt-1 font-mono text-sm tracking-widest text-amber-50">Code: {devHint}</p>
          </div>
        ) : null}

        <form className="mt-8 space-y-5" onSubmit={onVerify} aria-busy={busy}>
          <div>
            <span className="mb-3 block text-center text-[11px] font-black uppercase tracking-[0.12em] text-emerald-200/55">
              6-digit code
            </span>
            <OtpSixDigitInput
              value={code}
              onChange={(digits) => {
                setCode(digits);
                if (error) setError(null);
              }}
              disabled={busy || otpExpired}
              aria-invalid={error ? true : undefined}
              aria-describedby={error ? errorId : undefined}
            />
          </div>
          {error ? (
            <p id={errorId} role="alert" aria-live="assertive" className="text-center text-sm font-semibold text-rose-300">
              {error}
            </p>
          ) : null}
          {notice ? (
            <p role="status" aria-live="polite" className="text-center text-sm font-semibold text-emerald-200/80">
              {notice}
            </p>
          ) : null}
          {otpExpired ? (
            <p role="alert" className="text-center text-sm font-semibold text-rose-300">
              This code window expired. Resend a new verification code.
            </p>
          ) : null}
          <button
            type="submit"
            disabled={busy || code.replace(/\D/g, "").length !== 6 || otpExpired}
            aria-busy={busy}
            className="group flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-lime-400 px-4 py-3 text-sm font-black text-emerald-950 shadow-lg shadow-emerald-500/25 transition enabled:hover:-translate-y-0.5 disabled:opacity-50"
          >
            {busy ? (
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-emerald-950/30 border-t-emerald-950" aria-hidden />
            ) : null}
            {busy ? "Verifying…" : "Verify code"}
            {!busy ? <ArrowRight size={18} className="transition group-hover:translate-x-0.5" /> : null}
          </button>
        </form>

        <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <button
            type="button"
            disabled={resendBusy || resendRemaining > 0}
            aria-busy={resendBusy}
            onClick={() => void onResend()}
            className="inline-flex items-center justify-center gap-2 rounded-xl border border-emerald-400/25 bg-emerald-500/10 px-4 py-3 text-sm font-black text-emerald-100 transition hover:bg-emerald-500/20 disabled:opacity-50"
          >
            <RefreshCw size={16} className={resendBusy ? "animate-spin" : ""} />
            {resendBusy
              ? "Sending…"
              : resendRemaining > 0
                ? `Resend in ${resendRemaining}s`
                : "Resend code"}
          </button>
          <Link href="/forgot-password" className="text-center text-sm font-bold text-emerald-300/90 hover:text-white sm:text-right">
            ← Change email
          </Link>
        </div>

        <p className="mt-8 text-center text-sm font-semibold text-zinc-500">
          Prefer the email button? Open <span className="text-emerald-200/80">Reset Password</span> in the message,
          then set your new password here.
        </p>
      </div>
    </AuthGlassShell>
  );
}
