import type { Metadata } from "next";
import { FamilyHouseholdWorkspace } from "@/components/family-household/FamilyHouseholdWorkspace";
import { buildCanonicalAlternates } from "@/lib/brand/site-seo";

export const metadata: Metadata = {
  title: "Family Household | FIRE Nepal",
  description: "Manage household members, shared reminders, and family notifications.",
  alternates: buildCanonicalAlternates("/family/household"),
};

export default function FamilyHouseholdPage() {
  return (
    <div className="mx-auto max-w-3xl px-4 py-8">
      <FamilyHouseholdWorkspace />
    </div>
  );
}
