"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { PREVIEW_RECOVERY_FN240 } from "@/lib/admin-new-user-email/preview-recovery-fn240";

type DeliveryDiag = {
  vercelEnv: string;
  isProductionEnv: boolean;
  hasAdminTestEmail: boolean;
  hasWelcomeTestEmail: boolean;
  hasResendApiKey: boolean;
  adminMode: string;
  welcomeMode: string;
};

type ChannelResult = {
  ok: boolean;
  status: string | null;
  resendId: string | null;
  providerMessage: string | null;
  isMock: boolean;
  acceptedByResend: boolean;
};

type StatusPayload = {
  ok: boolean;
  error?: string;
  loginPath?: string;
  message?: string;
  readyToDispatch?: boolean;
  allowedRuntime?: boolean;
  delivery?: DeliveryDiag;
  outbox?: {
    admin: ChannelResult;
    welcome: ChannelResult;
  };
  temporary?: boolean;
};

type SendPayload = {
  ok: boolean;
  error?: string;
  message?: string;
  delivery?: DeliveryDiag;
  admin?: ChannelResult;
  welcome?: ChannelResult;
  cronHoldApplied?: boolean;
  note?: string;
};

function BoolPill({ ok, label }: { ok: boolean; label: string }) {
  return (
    <span
      style={{
        display: "inline-flex",
        alignItems: "center",
        gap: 6,
        padding: "6px 10px",
        borderRadius: 999,
        fontSize: 13,
        fontWeight: 600,
        background: ok ? "rgba(16,185,129,0.15)" : "rgba(239,68,68,0.12)",
        color: ok ? "#047857" : "#b91c1c",
        border: `1px solid ${ok ? "rgba(16,185,129,0.35)" : "rgba(239,68,68,0.28)"}`,
      }}
    >
      <span aria-hidden>{ok ? "✓" : "×"}</span>
      {label}
    </span>
  );
}

function ChannelCard({
  title,
  channel,
}: {
  title: string;
  channel: ChannelResult | null | undefined;
}) {
  if (!channel) {
    return (
      <section
        style={{
          background: "#fff",
          border: "1px solid #e5e7eb",
          borderRadius: 16,
          padding: 16,
        }}
      >
        <h2 style={{ margin: 0, fontSize: 17 }}>{title}</h2>
        <p style={{ margin: "8px 0 0", color: "#6b7280", fontSize: 14 }}>No result yet</p>
      </section>
    );
  }

  return (
    <section
      style={{
        background: "#fff",
        border: "1px solid #e5e7eb",
        borderRadius: 16,
        padding: 16,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", gap: 8, alignItems: "center" }}>
        <h2 style={{ margin: 0, fontSize: 17 }}>{title}</h2>
        <BoolPill
          ok={channel.acceptedByResend}
          label={channel.acceptedByResend ? "Resend accepted" : channel.isMock ? "Mock" : channel.status || "Pending"}
        />
      </div>
      <dl style={{ margin: "12px 0 0", display: "grid", gap: 8, fontSize: 14 }}>
        <div>
          <dt style={{ color: "#6b7280", margin: 0 }}>Status</dt>
          <dd style={{ margin: "2px 0 0", fontWeight: 600 }}>{channel.status ?? "—"}</dd>
        </div>
        <div>
          <dt style={{ color: "#6b7280", margin: 0 }}>Resend message ID</dt>
          <dd
            style={{
              margin: "2px 0 0",
              fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
              wordBreak: "break-all",
              fontWeight: 600,
            }}
          >
            {channel.resendId ?? "—"}
          </dd>
        </div>
        <div>
          <dt style={{ color: "#6b7280", margin: 0 }}>Provider message</dt>
          <dd style={{ margin: "2px 0 0", wordBreak: "break-word" }}>{channel.providerMessage ?? "—"}</dd>
        </div>
      </dl>
    </section>
  );
}

export default function PreviewRecoveryFn240Page() {
  const [loading, setLoading] = useState(true);
  const [sending, setSending] = useState(false);
  const [status, setStatus] = useState<StatusPayload | null>(null);
  const [sendResult, setSendResult] = useState<SendPayload | null>(null);
  const [error, setError] = useState<string | null>(null);

  const refresh = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch(PREVIEW_RECOVERY_FN240.apiPath, {
        method: "GET",
        credentials: "include",
        headers: { accept: "application/json" },
      });
      const json = (await res.json()) as StatusPayload;
      setStatus(json);
      if (!res.ok) {
        setError(json.message || json.error || `HTTP ${res.status}`);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : "Failed to load status");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const send = async () => {
    setSending(true);
    setError(null);
    setSendResult(null);
    try {
      const res = await fetch(PREVIEW_RECOVERY_FN240.apiPath, {
        method: "POST",
        credentials: "include",
        headers: { "content-type": "application/json", accept: "application/json" },
        body: "{}",
      });
      const json = (await res.json()) as SendPayload;
      setSendResult(json);
      if (!res.ok) {
        setError(json.message || json.error || `HTTP ${res.status}`);
      }
      await refresh();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Send failed");
    } finally {
      setSending(false);
    }
  };

  const delivery = sendResult?.delivery ?? status?.delivery;
  const ready = Boolean(status?.readyToDispatch);
  const unauthorized = status?.error === "unauthorized";
  const forbidden = status?.error === "forbidden_not_target_test_account";
  const adminResult = sendResult?.admin ?? status?.outbox?.admin;
  const welcomeResult = sendResult?.welcome ?? status?.outbox?.welcome;

  return (
    <main
      style={{
        minHeight: "100dvh",
        background: "linear-gradient(180deg, #ecfdf5 0%, #f8fafc 42%, #fff 100%)",
        padding: "20px 16px 40px",
        color: "#0f172a",
        fontFamily:
          'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif',
      }}
    >
      <div style={{ maxWidth: 520, margin: "0 auto", display: "grid", gap: 16 }}>
        <header style={{ display: "grid", gap: 8 }}>
          <p style={{ margin: 0, fontSize: 12, letterSpacing: "0.08em", textTransform: "uppercase", color: "#047857" }}>
            Temporary Preview recovery
          </p>
          <h1 style={{ margin: 0, fontSize: 28, lineHeight: 1.15 }}>FN-2026-000240 test emails</h1>
          <p style={{ margin: 0, color: "#475569", fontSize: 15, lineHeight: 1.45 }}>
            Mobile recovery for this existing verified test account only. Remove this page before
            Production merge.
          </p>
        </header>

        <section
          style={{
            background: "#fff",
            border: "1px solid #e5e7eb",
            borderRadius: 16,
            padding: 16,
            display: "grid",
            gap: 10,
          }}
        >
          <div style={{ fontSize: 14, color: "#64748b" }}>Target</div>
          <div style={{ fontWeight: 700, fontSize: 18 }}>{PREVIEW_RECOVERY_FN240.fireNepalId}</div>
          <div
            style={{
              fontFamily: "ui-monospace, SFMono-Regular, Menlo, monospace",
              fontSize: 12,
              wordBreak: "break-all",
              color: "#334155",
            }}
          >
            {PREVIEW_RECOVERY_FN240.userId}
          </div>
        </section>

        {unauthorized ? (
          <section
            style={{
              background: "#fff7ed",
              border: "1px solid #fdba74",
              borderRadius: 16,
              padding: 16,
              display: "grid",
              gap: 12,
            }}
          >
            <strong>Sign in required</strong>
            <p style={{ margin: 0, fontSize: 14, color: "#9a3412" }}>
              Open this page after signing in as the FN-2026-000240 test account.
            </p>
            <Link
              href={status?.loginPath || `/login?next=${encodeURIComponent(PREVIEW_RECOVERY_FN240.path)}`}
              style={{
                display: "block",
                textAlign: "center",
                background: "#0f766e",
                color: "#fff",
                textDecoration: "none",
                borderRadius: 14,
                padding: "14px 16px",
                fontWeight: 700,
                fontSize: 16,
              }}
            >
              Sign in to continue
            </Link>
          </section>
        ) : null}

        {forbidden ? (
          <section
            style={{
              background: "#fef2f2",
              border: "1px solid #fecaca",
              borderRadius: 16,
              padding: 16,
            }}
          >
            <strong>Wrong account</strong>
            <p style={{ margin: "8px 0 0", fontSize: 14, color: "#991b1b" }}>
              You are signed in, but not as the authorized FN-2026-000240 test account.
            </p>
          </section>
        ) : null}

        <section
          style={{
            background: "#fff",
            border: "1px solid #e5e7eb",
            borderRadius: 16,
            padding: 16,
            display: "grid",
            gap: 12,
          }}
        >
          <h2 style={{ margin: 0, fontSize: 17 }}>Environment readiness</h2>
          {loading && !delivery ? (
            <p style={{ margin: 0, color: "#64748b" }}>Checking Preview delivery mode…</p>
          ) : delivery ? (
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
              <BoolPill ok={!delivery.isProductionEnv} label={`env: ${delivery.vercelEnv}`} />
              <BoolPill ok={delivery.hasAdminTestEmail} label="admin test email" />
              <BoolPill ok={delivery.hasWelcomeTestEmail} label="welcome test email" />
              <BoolPill ok={delivery.hasResendApiKey} label="Resend key" />
              <BoolPill ok={delivery.adminMode === "test"} label={`adminMode=${delivery.adminMode}`} />
              <BoolPill ok={delivery.welcomeMode === "test"} label={`welcomeMode=${delivery.welcomeMode}`} />
            </div>
          ) : (
            <p style={{ margin: 0, color: "#64748b" }}>Delivery diagnostics unavailable</p>
          )}
          <p style={{ margin: 0, fontSize: 13, color: "#64748b", lineHeight: 1.4 }}>
            Dispatch stays disabled until Preview test mode is ready. No API keys or inbox addresses
            are shown.
          </p>
        </section>

        <button
          type="button"
          disabled={!ready || sending || unauthorized || forbidden}
          onClick={() => void send()}
          style={{
            width: "100%",
            border: 0,
            borderRadius: 16,
            padding: "18px 16px",
            fontSize: 18,
            fontWeight: 800,
            color: "#fff",
            background: !ready || unauthorized || forbidden ? "#94a3b8" : sending ? "#0f766e" : "#047857",
            boxShadow: ready && !unauthorized && !forbidden ? "0 10px 24px rgba(4,120,87,0.25)" : "none",
            opacity: sending ? 0.85 : 1,
            WebkitTapHighlightColor: "transparent",
          }}
        >
          {sending ? "Sending…" : "Send Test Emails"}
        </button>

        {error ? (
          <p
            style={{
              margin: 0,
              padding: 12,
              borderRadius: 12,
              background: "#fef2f2",
              color: "#991b1b",
              fontSize: 14,
            }}
          >
            {error}
          </p>
        ) : null}

        {sendResult?.cronHoldApplied ? (
          <p
            style={{
              margin: 0,
              padding: 12,
              borderRadius: 12,
              background: "#ecfeff",
              color: "#155e75",
              fontSize: 13,
            }}
          >
            Production cron hold applied for this test ID before dispatch. Admin and Welcome results
            below show Resend acceptance IDs only.
          </p>
        ) : null}

        <ChannelCard title="Admin notification" channel={adminResult} />
        <ChannelCard title="User welcome" channel={welcomeResult} />

        <section style={{ display: "grid", gap: 8 }}>
          <button
            type="button"
            onClick={() => void refresh()}
            style={{
              width: "100%",
              borderRadius: 14,
              border: "1px solid #cbd5e1",
              background: "#fff",
              padding: "12px 14px",
              fontWeight: 650,
              fontSize: 15,
            }}
          >
            Refresh status
          </button>
          <p style={{ margin: 0, fontSize: 12, color: "#94a3b8", textAlign: "center" }}>
            After Resend acceptance, confirm inbox delivery in the Resend dashboard.
          </p>
        </section>
      </div>
    </main>
  );
}
