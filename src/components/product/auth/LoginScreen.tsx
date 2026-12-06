"use client";

import { ArrowRight, Fingerprint, Flame } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { startTransition, useEffect, useId, useRef, useState, type FormEvent } from "react";
import { TotpChallengeForm } from "@/components/auth/TotpChallengeForm";
import { AuthGlassShell } from "@/components/product/auth/AuthGlassShell";
import { useProductAuth } from "@/contexts/ProductAuthContext";
import { resolvePasskeyCapability, type PasskeyCapability } from "@/lib/auth/passkey-capability";
import { isPasskeysFeatureEnabled } from "@/lib/auth/passkeys-config";
import { getMfaAssurance, sessionNeedsMfaChallenge } from "@/lib/auth/mfa";
import {
  evaluatePrimaryAuthWorkspaceGate,
  totpChallengeCopyAfterPrimaryAuth,
  type PrimaryAuthMethod,
} from "@/lib/auth/passkey-session-assurance";
import {
  DEFAULT_POST_LOGIN_PATH,
  isMiddlewareProtectedNextPath,
  sanitizeInternalNextPath,
} from "@/lib/auth-redirect";
import {
  clearSupabaseAuthTokenCookiesInBrowser,
  shouldRecoverOversizedAuthCookies,
} from "@/lib/supabase/auth-cookie-recovery";
import { FORM_MESSAGES, focusFirstInvalid } from "@/lib/ux/form-messages";

function decodeNext(raw: string | null): string {
  return sanitizeInternalNextPath(raw, DEFAULT_POST_LOGIN_PATH);
}

type LoginPhase = "idle" | "loading" | "signing";

/** Abort stuck "Opening your workspace…" if soft-nav bounces back to /login. */
const REDIRECT_STALL_MS = 8_000;

export function LoginScreen() {
  const { login, loginWithPasskey, user, loading, logout, authMode } = useProductAuth();
  const router = useRouter();
  const searchParams = useSearchParams();
  const next = decodeNext(searchParams.get("next"));
  const authRecovery = searchParams.get("auth_recovery") === "1";
  const passkeysEnabled = isPasskeysFeatureEnabled() && authMode === "supabase";
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [rememberMe, setRememberMe] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [loginPhase, setLoginPhase] = useState<LoginPhase>("idle");
  const [redirectStalled, setRedirectStalled] = useState(false);
  const [capability, setCapability] = useState<PasskeyCapability | null>(null);
  const [mfaRequired, setMfaRequired] = useState(false);
  const [primaryAuthMethod, setPrimaryAuthMethod] = useState<PrimaryAuthMethod | null>(null);
  /**
   * Blocks redirect until AAL is known for Supabase sessions.
   * Starts true for Supabase so an existing session cannot soft-nav before the probe.
   */
  const [mfaProbePending, setMfaProbePending] = useState(() => authMode === "supabase");
  const busy = loginPhase !== "idle";
  const redirecting =
    Boolean(user) && !loading && !redirectStalled && !mfaRequired && !mfaProbePending;
  const errorId = useId();
  const formRef = useRef<HTMLFormElement>(null);
  const redirectedRef = useRef(false);
  const hardNavRef = useRef(false);
  /** Fresh password/passkey sign-in owns MFA — skip the session-bootstrap probe. */
  const postAuthOwnedRef = useRef(false);
  const sessionMfaProbedRef = useRef(false);
  const totpCopy = totpChallengeCopyAfterPrimaryAuth(primaryAuthMethod ?? "password");

  async function continueAfterPrimaryAuth(method: PrimaryAuthMethod): Promise<void> {
    postAuthOwnedRef.current = true;
    sessionMfaProbedRef.current = true;
    redirectedRef.current = false;
    setPrimaryAuthMethod(method);
    setMfaProbePending(true);
    setMfaRequired(false);

    let needsChallenge = false;
    if (authMode === "supabase") {
      try {
        const aal = await getMfaAssurance();
        // Method-aware gate: password never uses passkey exception; passkey exception
        // stays fail-closed until Auth emits verified UV in trusted claims.
        const gate = evaluatePrimaryAuthWorkspaceGate(aal, method);
        console.log("[auth] Post-primary AAL gate", {
          method,
          currentLevel: aal.currentLevel,
          nextLevel: aal.nextLevel,
          outcome: gate.outcome,
          reason: gate.reason,
        });
        // Auth-driven only — Option B UV exception is blocked today (no trusted UV claims).
        needsChallenge = gate.outcome === "require_totp_challenge" || sessionNeedsMfaChallenge(aal);
      } catch {
        /* Fail open for non-MFA path: do not block password login if AAL probe errors. */
      }
    }

    if (needsChallenge) {
      setMfaRequired(true);
      setMfaProbePending(false);
      setLoginPhase("idle");
      return;
    }

    // Match pre-MFA behavior: set hardNav *before* allowing redirect so middleware-protected
    // destinations use full navigation (avoids soft-nav bounce → stall logout).
    hardNavRef.current = true;
    setLoginPhase("signing");
    setMfaProbePending(false);
  }

  useEffect(() => {
    if (!passkeysEnabled) return;
    let cancelled = false;
    void resolvePasskeyCapability().then((c) => {
      if (!cancelled) setCapability(c);
    });
    return () => {
      cancelled = true;
    };
  }, [passkeysEnabled]);

  useEffect(() => {
    if (typeof document === "undefined") return;
    const names = document.cookie
      .split(";")
      .map((part) => part.trim().split("=")[0] ?? "")
      .filter(Boolean);
    if (authRecovery || shouldRecoverOversizedAuthCookies(names)) {
      clearSupabaseAuthTokenCookiesInBrowser();
    }
  }, [authRecovery]);

  // Existing session on /login: probe MFA once. Fresh sign-in uses continueAfterPrimaryAuth.
  useEffect(() => {
    if (authMode !== "supabase") {
      setMfaProbePending(false);
      return;
    }
    if (loading) return;
    if (!user) {
      sessionMfaProbedRef.current = false;
      postAuthOwnedRef.current = false;
      setPrimaryAuthMethod(null);
      setMfaRequired(false);
      setMfaProbePending(false);
      return;
    }
    if (postAuthOwnedRef.current || sessionMfaProbedRef.current || mfaRequired) return;

    let cancelled = false;
    sessionMfaProbedRef.current = true;
    setMfaProbePending(true);
    void (async () => {
      try {
        const aal = await getMfaAssurance();
        if (cancelled || postAuthOwnedRef.current) return;
        if (sessionNeedsMfaChallenge(aal)) {
          setMfaRequired(true);
          redirectedRef.current = false;
          hardNavRef.current = false;
          setLoginPhase("idle");
          setMfaProbePending(false);
          return;
        }
        // Prefer hard nav for middleware-protected `next` (same as password sign-in).
        if (isMiddlewareProtectedNextPath(next)) {
          hardNavRef.current = true;
        }
        setMfaProbePending(false);
      } catch {
        if (!cancelled && !postAuthOwnedRef.current) {
          if (isMiddlewareProtectedNextPath(next)) {
            hardNavRef.current = true;
          }
          setMfaProbePending(false);
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [loading, user, authMode, mfaRequired, next]);

  useEffect(() => {
    if (loading) return;
    if (!user) {
      redirectedRef.current = false;
      hardNavRef.current = false;
      setRedirectStalled(false);
      return;
    }
    if (mfaRequired || mfaProbePending) return;
    if (redirectStalled) return;
    if (redirectedRef.current) return;
    redirectedRef.current = true;

    // Password / passkey sign-in → middleware-protected next: full navigation so cookies
    // and middleware getUser() stay aligned (fixes My Profile bounce/spinner).
    if (hardNavRef.current && isMiddlewareProtectedNextPath(next)) {
      console.log("[auth] Redirect completed (hard)", { next });
      window.location.assign(next);
      return;
    }

    startTransition(() => {
      router.replace(next);
    });
    console.log("[auth] Redirect completed", { next });
  }, [loading, user, router, next, redirectStalled, mfaRequired, mfaProbePending]);

  useEffect(() => {
    if (!redirecting) return undefined;
    const timer = window.setTimeout(() => {
      // Soft-nav bounced back to /login (still mounted) — stop the infinite spinner.
      if (typeof window !== "undefined" && window.location.pathname.startsWith("/login")) {
        setRedirectStalled(true);
        redirectedRef.current = false;
        hardNavRef.current = false;
        setLoginPhase("idle");
        setError("Could not open your workspace from this session. Please sign in again.");
        void logout();
      }
    }, REDIRECT_STALL_MS);
    return () => window.clearTimeout(timer);
  }, [redirecting, logout]);

  useEffect(() => {
    if (loginPhase !== "loading") return undefined;
    const timer = window.setTimeout(() => setLoginPhase("signing"), 350);
    return () => window.clearTimeout(timer);
  }, [loginPhase]);

  async function onPasskeySignIn() {
    if (busy || redirecting || mfaRequired || !passkeysEnabled) return;
    setError(null);
    setInfo(null);
    setRedirectStalled(false);
    if (capability && !capability.webAuthnSupported) {
      setError("This browser does not support passkeys. Use email and password instead.");
      return;
    }
    setLoginPhase("loading");
    postAuthOwnedRef.current = true;
    setMfaProbePending(true);
    const r = await loginWithPasskey(rememberMe);
    if (!r.ok) {
      postAuthOwnedRef.current = false;
      setMfaProbePending(false);
      setLoginPhase("idle");
      if (r.cancelled) {
        setInfo(r.error ?? "Passkey sign-in was cancelled.");
        return;
      }
      setError(r.error ?? "Could not sign in with a passkey. Try again or use email and password.");
      return;
    }
    await continueAfterPrimaryAuth("passkey");
  }

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (busy || redirecting || mfaRequired) return;
    setError(null);
    setInfo(null);
    setRedirectStalled(false);
    if (!email.trim()) {
      setError(FORM_MESSAGES.emailInvalid);
      focusFirstInvalid(formRef.current);
      return;
    }
    if (password.length < 6) {
      setError(FORM_MESSAGES.passwordTooShort);
      focusFirstInvalid(formRef.current);
      return;
    }
    setLoginPhase("loading");
    // Claim MFA ownership before login resolves so the session-bootstrap probe cannot
    // soft-nav ahead of hardNav (regression: stall logout after TOTP MFA landed).
    postAuthOwnedRef.current = true;
    setMfaProbePending(true);
    const r = await login(email, password, rememberMe);
    if (!r.ok) {
      postAuthOwnedRef.current = false;
      setMfaProbePending(false);
      setLoginPhase("idle");
      setError(r.error ?? "Could not sign in. Check your email and password, then try again.");
      return;
    }
    await continueAfterPrimaryAuth("password");
  }

  const buttonLabel =
    loginPhase === "loading"
      ? "Loading..."
      : loginPhase === "signing" || redirecting
        ? "Signing you in..."
        : "Continue";

  const passkeyLabel = capability?.signInLabel ?? "Sign in with Passkey";

  // Paint the form immediately. Only swap to a full-page spinner when an existing
  // session is confirmed and we are redirecting — never block first paint on getSession.
  if (redirecting) {
    return (
      <AuthGlassShell>
        <div className="flex min-h-[50vh] flex-col items-center justify-center gap-3 rounded-[1.5rem] border border-emerald-400/15 bg-white/[0.03] p-10 backdrop-blur-xl">
          <div className="h-10 w-10 animate-spin rounded-full border-2 border-emerald-400/30 border-t-emerald-400" aria-hidden />
          <p className="text-sm font-semibold text-emerald-100/75">Opening your workspace…</p>
        </div>
      </AuthGlassShell>
    );
  }

  return (
    <AuthGlassShell>
      <div className="rounded-[1.5rem] border border-emerald-400/18 bg-white/[0.04] p-6 shadow-[0_24px_80px_rgba(0,0,0,0.45)] backdrop-blur-2xl sm:p-8">
        <div className="flex items-center gap-3">
          <span className="grid h-12 w-12 place-items-center rounded-2xl bg-gradient-to-br from-emerald-400 to-lime-400 text-emerald-950 shadow-lg shadow-emerald-500/25 ring-1 ring-white/15">
            <Flame size={22} />
          </span>
          <div>
            <h1 className="text-2xl font-black tracking-tight text-white sm:text-3xl">Sign in</h1>
            <p className="text-xs font-bold uppercase tracking-[0.12em] text-emerald-200/45">Secure workspace access</p>
          </div>
        </div>
        <p className="mt-4 text-sm font-medium leading-relaxed text-emerald-100/65">
          Encrypted session cookie, bank-grade transport, and local-first dashboards after authentication.
        </p>
        {authRecovery ? (
          <p role="status" className="mt-4 text-sm font-semibold text-amber-200/90">
            Your previous session cookies were too large or corrupted and were cleared. Sign in again to continue.
          </p>
        ) : null}
        {loading || (user && mfaProbePending && !mfaRequired) ? (
          <p role="status" className="mt-3 text-xs font-semibold text-emerald-200/50">
            {loading ? "Checking for an existing session…" : "Verifying secure session…"}
          </p>
        ) : null}

        {mfaRequired && user ? (
          <div className="mt-8 space-y-3">
            <p className="text-sm font-semibold text-emerald-100/80">
              {totpCopy.intro}{" "}
              <span className="text-white">{user.email}</span>
            </p>
            <TotpChallengeForm
              title={totpCopy.title}
              submitLabel={totpCopy.submitLabel}
              onVerified={() => {
                setMfaRequired(false);
                hardNavRef.current = true;
                redirectedRef.current = false;
                setLoginPhase("signing");
                setMfaProbePending(false);
              }}
              onCancel={() => {
                setMfaRequired(false);
                setPrimaryAuthMethod(null);
                setLoginPhase("idle");
                postAuthOwnedRef.current = false;
                void logout();
              }}
            />
          </div>
        ) : null}

        {!mfaRequired && passkeysEnabled ? (
          <div className="mt-8 space-y-3">
            <button
              type="button"
              disabled={busy || capability?.webAuthnSupported === false}
              onClick={() => {
                void onPasskeySignIn();
              }}
              aria-busy={busy}
              className="group flex w-full min-h-[52px] items-center justify-center gap-2 rounded-xl border border-emerald-400/35 bg-emerald-500/15 px-4 py-3 text-sm font-black text-emerald-50 shadow-[0_0_0_1px_rgba(52,211,153,0.12)] transition enabled:hover:border-emerald-300/50 enabled:hover:bg-emerald-500/25 disabled:opacity-60"
            >
              {busy ? (
                <span className="h-4 w-4 animate-spin rounded-full border-2 border-emerald-200/30 border-t-emerald-100" aria-hidden />
              ) : (
                <Fingerprint size={18} className="text-emerald-300" aria-hidden />
              )}
              {busy ? buttonLabel : passkeyLabel}
            </button>
            <p className="text-center text-[11px] font-semibold leading-relaxed text-emerald-200/45">
              {capability?.hint ??
                "Use Face ID, Touch ID, fingerprint, Windows Hello, or a saved passkey. No email required."}
            </p>
            <div className="flex items-center gap-3 py-1" aria-hidden>
              <div className="h-px flex-1 bg-white/10" />
              <span className="text-[10px] font-black uppercase tracking-[0.16em] text-zinc-500">or use email</span>
              <div className="h-px flex-1 bg-white/10" />
            </div>
          </div>
        ) : null}

        {!mfaRequired ? (
          <form
            ref={formRef}
            className={`space-y-4 ${passkeysEnabled ? "mt-4" : "mt-8"}`}
            onSubmit={onSubmit}
            aria-busy={busy}
          >
            <label className="block">
              <span className="mb-1.5 block text-[11px] font-black uppercase tracking-[0.12em] text-emerald-200/55">
                Email
              </span>
              <input
                type="email"
                autoComplete="email"
                inputMode="email"
                enterKeyHint="next"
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
                required
              />
            </label>
            <label className="block">
              <span className="mb-1.5 block text-[11px] font-black uppercase tracking-[0.12em] text-emerald-200/55">
                Password
              </span>
              <input
                type="password"
                autoComplete="current-password"
                enterKeyHint="go"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (error) setError(null);
                }}
                disabled={busy}
                aria-invalid={error ? true : undefined}
                aria-describedby={error ? errorId : undefined}
                className="w-full rounded-xl border border-white/10 bg-black/35 px-4 py-3 text-sm font-semibold text-white outline-none ring-emerald-400/30 placeholder:text-zinc-600 focus:ring-2"
                placeholder="Your password"
                required
                minLength={6}
              />
              <span className="mt-1.5 block text-[11px] font-semibold text-emerald-200/40">
                Use the password for your FIRE Nepal account.
              </span>
            </label>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <label className="inline-flex cursor-pointer items-center gap-2 text-sm font-bold text-emerald-100/80">
                <input
                  type="checkbox"
                  checked={rememberMe}
                  onChange={(e) => setRememberMe(e.target.checked)}
                  disabled={busy}
                  className="h-4 w-4 rounded border-emerald-400/40 bg-black/40 text-emerald-500 focus:ring-emerald-500/40"
                />
                Remember me
              </label>
              <Link href="/forgot-password" className="text-sm font-black text-emerald-300 transition hover:text-white">
                Forgot password?
              </Link>
            </div>

            {error ? (
              <p id={errorId} role="alert" aria-live="assertive" className="text-sm font-semibold text-rose-300">
                {error}
              </p>
            ) : null}
            {info && !error ? (
              <p role="status" className="text-sm font-semibold text-amber-200/90">
                {info}
              </p>
            ) : null}
            <button
              type="submit"
              disabled={busy}
              aria-busy={busy}
              className="group flex w-full min-h-[48px] items-center justify-center gap-2 rounded-xl bg-gradient-to-r from-emerald-500 to-lime-400 px-4 py-3 text-sm font-black text-emerald-950 shadow-lg shadow-emerald-500/25 transition enabled:hover:-translate-y-0.5 enabled:hover:shadow-emerald-400/35 disabled:opacity-60"
            >
              {busy ? (
                <span
                  className="h-4 w-4 animate-spin rounded-full border-2 border-emerald-950/30 border-t-emerald-950"
                  aria-hidden
                />
              ) : null}
              {buttonLabel}
              {!busy ? <ArrowRight size={18} className="transition group-hover:translate-x-0.5" /> : null}
            </button>
          </form>
        ) : null}

        {!mfaRequired ? (
          <p className="mt-8 text-center text-sm font-semibold text-zinc-400">
            New here?{" "}
            <Link href="/signup" className="font-black text-emerald-300 hover:text-white">
              Create an account
            </Link>
          </p>
        ) : null}
      </div>
    </AuthGlassShell>
  );
}
