import type { Metadata } from "next";
import localFont from "next/font/local";
import { PortfolioGoldPage } from "@/components/portfolio/portfolio-route-views";

const manrope = localFont({
  src: "../../../fonts/manrope/Manrope-Variable.woff2",
  variable: "--font-gs-premium",
  display: "swap",
  weight: "500 800",
});

export const metadata: Metadata = {
  title: "Gold & Silver | Portfolio | FIRE Nepal",
  description: "Gold and silver holdings with NPR marks and ledger sync.",
};

export default function Page() {
  return (
    <div className={`${manrope.variable} gs-premium-root min-w-0`}>
      <PortfolioGoldPage />
    </div>
  );
}
