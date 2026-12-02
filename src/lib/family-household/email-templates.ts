import type { FamilySharedReminderView } from "@/lib/family-household/types";

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function formatNpr(n: number | null): string {
  if (n == null || !Number.isFinite(n)) return "—";
  return `NPR ${Math.round(n).toLocaleString("en-IN")}`;
}

export function buildFamilyPingEmail(input: {
  householdName: string;
  actorLabel: string;
  reminders: FamilySharedReminderView[];
  totalUpcomingNpr: number;
  workspaceUrl: string;
}): { subject: string; html: string; text: string } {
  const overdue = input.reminders.filter((r) => r.paymentStatus === "overdue").length;
  const upcoming = input.reminders.filter((r) => r.paymentStatus === "upcoming").length;
  const subject = `FIRE Nepal · ${input.householdName}: ${overdue ? `${overdue} overdue` : `${upcoming} upcoming`} family reminder${input.reminders.length === 1 ? "" : "s"}`;

  const rows = input.reminders
    .map((r) => {
      return `<tr>
        <td style="padding:8px 10px;border-bottom:1px solid #d1fae5;">${escapeHtml(r.title)}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #d1fae5;">${escapeHtml(formatNpr(r.amountNpr))}</td>
        <td style="padding:8px 10px;border-bottom:1px solid #d1fae5;">${escapeHtml(r.dueDate)} ${escapeHtml(r.dueTime)} (${escapeHtml(r.timezone)})</td>
        <td style="padding:8px 10px;border-bottom:1px solid #d1fae5;">${escapeHtml(r.paymentStatus)}</td>
      </tr>`;
    })
    .join("");

  const html = `<!doctype html>
<html><body style="font-family:system-ui,-apple-system,sans-serif;background:#ecfdf5;color:#064e3b;padding:24px;">
  <div style="max-width:640px;margin:0 auto;background:#fff;border:1px solid #a7f3d0;border-radius:16px;overflow:hidden;">
    <div style="padding:20px 24px;background:linear-gradient(90deg,#10b981,#84cc16);color:#052e16;">
      <p style="margin:0;font-size:12px;font-weight:800;letter-spacing:0.12em;text-transform:uppercase;">FIRE Nepal Family Board</p>
      <h1 style="margin:8px 0 0;font-size:22px;">${escapeHtml(input.householdName)}</h1>
    </div>
    <div style="padding:20px 24px;">
      <p style="margin:0 0 12px;font-size:14px;"><strong>${escapeHtml(input.actorLabel)}</strong> shared a family payment summary.</p>
      <p style="margin:0 0 16px;font-size:14px;">Total amount in this ping: <strong>${escapeHtml(formatNpr(input.totalUpcomingNpr))}</strong> · ${overdue} overdue · ${upcoming} upcoming</p>
      <table style="width:100%;border-collapse:collapse;font-size:13px;">
        <thead>
          <tr style="text-align:left;background:#ecfdf5;">
            <th style="padding:8px 10px;">Reminder</th>
            <th style="padding:8px 10px;">Amount</th>
            <th style="padding:8px 10px;">Due</th>
            <th style="padding:8px 10px;">Status</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
      <p style="margin:20px 0 0;">
        <a href="${escapeHtml(input.workspaceUrl)}" style="display:inline-block;padding:12px 18px;border-radius:12px;background:#059669;color:#ecfdf5;font-weight:800;text-decoration:none;">Open Family Workspace</a>
      </p>
      <p style="margin:16px 0 0;font-size:12px;color:#047857;">Only explicitly shared reminders are included. Private finances are not shared.</p>
    </div>
  </div>
</body></html>`;

  const textLines = [
    `FIRE Nepal Family Board — ${input.householdName}`,
    `${input.actorLabel} shared a family payment summary.`,
    `Total: ${formatNpr(input.totalUpcomingNpr)} · ${overdue} overdue · ${upcoming} upcoming`,
    "",
    ...input.reminders.map(
      (r) =>
        `- ${r.title} | ${formatNpr(r.amountNpr)} | Due ${r.dueDate} ${r.dueTime} (${r.timezone}) | ${r.paymentStatus}`,
    ),
    "",
    `Open Family Workspace: ${input.workspaceUrl}`,
  ];

  return { subject, html, text: textLines.join("\n") };
}

export function buildFamilyInviteEmail(input: {
  householdName: string;
  inviterLabel: string;
  acceptUrl: string;
  expiresAtIso: string;
}): { subject: string; html: string; text: string } {
  const expiry = new Date(input.expiresAtIso);
  const formattedExpiry = Number.isNaN(expiry.getTime())
    ? input.expiresAtIso
    : expiry.toLocaleString("en-US", {
        dateStyle: "long",
        timeStyle: "short",
        timeZone: "Asia/Kathmandu",
      }) + " (Nepal Time)";
  const subject = `You're invited to ${input.householdName} on FIRE Nepal`;
  const html = `<!doctype html>
<html><body style="font-family:system-ui,sans-serif;background:#ecfdf5;color:#064e3b;padding:24px;">
  <div style="max-width:560px;margin:0 auto;background:#fff;border:1px solid #a7f3d0;border-radius:16px;padding:24px;">
    <h1 style="margin:0 0 12px;font-size:20px;">Join ${escapeHtml(input.householdName)}</h1>
    <p style="margin:0 0 12px;font-size:14px;"><strong>${escapeHtml(input.inviterLabel)}</strong> invited you to join their Family Workspace on FIRE Nepal.</p>
    <p style="margin:0 0 16px;font-size:14px;">Stay connected with your family and share important reminders and information.</p>
    <p style="margin:0 0 16px;font-size:13px;">Sign in with this email address to accept. Invitation expires ${escapeHtml(formattedExpiry)}.</p>
    <a href="${escapeHtml(input.acceptUrl)}" style="display:inline-block;padding:12px 18px;border-radius:12px;background:#059669;color:#ecfdf5;font-weight:800;text-decoration:none;">Accept invitation</a>
    <p style="margin:24px 0 0;padding-top:16px;border-top:1px solid #d1fae5;font-size:13px;font-weight:700;text-align:center;color:#047857;">Stay Connected. Share Important Reminders. Care for Your Family.</p>
  </div>
</body></html>`;
  const text = [
    `Join ${input.householdName} on FIRE Nepal`,
    `${input.inviterLabel} invited you to join their Family Workspace on FIRE Nepal.`,
    "Stay connected with your family and share important reminders and information.",
    `Accept (sign in with this email): ${input.acceptUrl}`,
    `Expires: ${formattedExpiry}`,
    "",
    "Stay Connected. Share Important Reminders. Care for Your Family.",
  ].join("\n");
  return { subject, html, text };
}
