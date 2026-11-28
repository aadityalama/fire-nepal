import type { Metadata } from "next";
import { Suspense } from "react";
import { FamilyInviteAcceptClient } from "@/components/family-household/FamilyInviteAcceptClient";
import { buildCanonicalAlternates } from "@/lib/brand/site-seo";

export const metadata: Metadata = {
  title: "Accept Family Invitation | FIRE Nepal",
  description: "Accept a secure FIRE Nepal family household invitation.",
  alternates: buildCanonicalAlternates("/family/invite"),
};

export default function FamilyInvitePage() {
  return (
    <Suspense fallback={<div className="p-8 text-center text-sm font-semibold">Loading invitation…</div>}>
      <FamilyInviteAcceptClient />
    </Suspense>
  );
}
