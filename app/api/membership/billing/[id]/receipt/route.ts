import { NextResponse } from "next/server";
import { fetchOwnedPaidLedgerForReceipt } from "@/lib/membership-billing/fetch-billing-history";
import { buildMembershipReceiptPdf } from "@/lib/membership-billing/receipt-pdf";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import { createSupabaseServiceRoleClient } from "@/lib/supabase/admin";
import { createServerSupabaseClient } from "@/lib/supabase/server";

type RouteParams = { params: Promise<{ id: string }> };

/**
 * Download a PDF receipt for a verified successful payment owned by the signed-in user.
 * Rejects cross-user access (IDOR) and unpaid / pending / request-only rows.
 */
export async function GET(_request: Request, ctx: RouteParams) {
  if (!isSupabaseConfigured()) {
    return NextResponse.json({ error: "Supabase is not configured" }, { status: 503 });
  }

  try {
    const { id } = await ctx.params;
    const ledgerId = typeof id === "string" ? id.trim() : "";
    if (!ledgerId || ledgerId.length > 80) {
      return NextResponse.json({ error: "Invalid receipt id" }, { status: 400 });
    }

    const supabase = await createServerSupabaseClient();
    const {
      data: { user },
      error: userErr,
    } = await supabase.auth.getUser();
    if (userErr || !user?.id) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    }

    const admin = createSupabaseServiceRoleClient();
    if (!admin) {
      return NextResponse.json({ error: "Service role is not configured" }, { status: 503 });
    }

    const owned = await fetchOwnedPaidLedgerForReceipt(admin, user.id, ledgerId);
    if (!owned) {
      return NextResponse.json({ error: "Receipt not found" }, { status: 404 });
    }

    const pdf = await buildMembershipReceiptPdf(owned);
    const filename = `${owned.payment.receiptNumber ?? `FN-RCP-${ledgerId.slice(0, 8)}`}.pdf`;

    return new NextResponse(Buffer.from(pdf), {
      status: 200,
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${filename}"`,
        "Cache-Control": "no-store",
      },
    });
  } catch (e) {
    const message = e instanceof Error ? e.message : "Server error";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
