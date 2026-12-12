import type { Metadata } from "next";
import { SubscriptionBillingPage } from "@/components/dashboard/SubscriptionBillingPage";

export const metadata: Metadata = {
  title: "Subscription & Billing | FIRE Nepal Dashboard",
  description:
    "View your FIRE Nepal membership status, lifetime payment history, and download verified payment receipts.",
};

export default function DashboardSubscriptionBillingPage() {
  return <SubscriptionBillingPage />;
}
