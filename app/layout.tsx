import type { Metadata } from "next";
import { Great_Vibes } from "next/font/google";
import localFont from "next/font/local";
import Script from "next/script";
import { FireNepalStructuredData } from "@/components/brand/FireNepalStructuredData";
import { ProductProviders } from "@/components/product/ProductProviders";
import { ASSET_RECOVERY_BOOTSTRAP } from "@/lib/client/asset-recovery-bootstrap";
import { buildRootMetadata } from "@/lib/brand/site-seo";
import "./globals.css";

/**
 * Self-hosted Noto Sans Devanagari (variable). Avoids next/font/google build-time
 * fetches that Turbopack reports as "Module not found" when gstatic 404s.
 */
const notoSansDevanagari = localFont({
  src: "./fonts/NotoSansDevanagari-Variable.woff2",
  variable: "--font-devanagari",
  display: "swap",
  weight: "100 900",
});

const greatVibes = Great_Vibes({
  subsets: ["latin"],
  variable: "--font-signature",
  display: "swap",
  weight: "400",
});

export const metadata: Metadata = buildRootMetadata();

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" data-homepage-language="en" suppressHydrationWarning>
      <body className={`${notoSansDevanagari.variable} ${greatVibes.variable}`}>
        <FireNepalStructuredData />
        <Script id="fire-nepal-asset-recovery" strategy="beforeInteractive">
          {ASSET_RECOVERY_BOOTSTRAP}
        </Script>
        <Script id="fire-nepal-theme-init" strategy="beforeInteractive">
          {`(function(){try{var k="fire-nepal-theme-v1";var raw=localStorage.getItem(k);var mode=raw==="light"||raw==="dark"||raw==="system"?raw:"dark";var dark=mode==="dark"||(mode==="system"&&window.matchMedia("(prefers-color-scheme: dark)").matches);var r=dark?"dark":"light";document.documentElement.setAttribute("data-fire-theme",r);document.documentElement.style.colorScheme=r;}catch(e){document.documentElement.setAttribute("data-fire-theme","dark");document.documentElement.style.colorScheme="dark";}})();`}
        </Script>
        <ProductProviders>{children}</ProductProviders>
      </body>
    </html>
  );
}
