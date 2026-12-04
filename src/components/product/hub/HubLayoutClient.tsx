"use client";

import type { ReactNode } from "react";
import { Suspense } from "react";
import { DashboardAccessGuard } from "@/components/auth/DashboardAccessGuard";
import { ProductAppShell } from "@/components/product/shell/ProductAppShell";

function HubShellFallback() {
  return (
    <div className="mx-auto max-w-full space-y-4 px-1 py-4 sm:space-y-5" aria-busy="true" aria-label="Loading hub">
      <div className="h-8 w-48 animate-pulse rounded-lg bg-emerald-500/10" />
      <div className="h-4 w-72 max-w-full animate-pulse rounded bg-emerald-500/10" />
      <div className="grid grid-cols-2 gap-3 sm:gap-4 lg:grid-cols-4">
        {Array.from({ length: 8 }).map((_, i) => (
          <div key={i} className="h-[120px] animate-pulse rounded-2xl border border-emerald-400/10 bg-emerald-950/30" />
        ))}
      </div>
    </div>
  );
}

export function HubLayoutClient({ children }: { children: ReactNode }) {
  return (
    <DashboardAccessGuard>
      <ProductAppShell>
        <Suspense fallback={<HubShellFallback />}>{children}</Suspense>
      </ProductAppShell>
    </DashboardAccessGuard>
  );
}
