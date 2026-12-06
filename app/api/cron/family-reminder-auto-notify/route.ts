import { NextResponse } from "next/server";
import { blockedPasskeyStagingCronResponse } from "@/lib/cron/passkey-staging-cron-guard";

/**
 * Optional automatic family notifications for shares with auto_notify_family=true.
 * Opt-in only — not enabled in the default scheduled-reminders cron.
 *
 * Deployment prerequisite: wire this path in vercel.json only after product confirms
 * Elite policy + migration apply. Current handler is a safe no-op probe.
 */
export async function GET(request: Request) {
  const stagingBlocked = blockedPasskeyStagingCronResponse();
  if (stagingBlocked) return stagingBlocked;

  const auth = request.headers.get("authorization") || "";
  const secret = process.env.CRON_SECRET?.trim();
  if (!secret || auth !== `Bearer ${secret}`) {
    return NextResponse.json({ ok: false, error: "Unauthorized" }, { status: 401 });
  }
  return NextResponse.json({
    ok: true,
    enabled: false,
    message:
      "Automatic family notify cron is scaffolded but disabled until auto_notify_family workflow is activated.",
  });
}
