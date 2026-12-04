"use client";

import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import { useProductAuth } from "@/contexts/ProductAuthContext";
import {
  defaultMembershipRecord,
  type FireMembershipRecord,
  type FireMembershipTier,
} from "@/lib/fire-membership";
import type { CanonicalMembership } from "@/lib/membership/canonical";
import { deriveCanonicalMembership } from "@/lib/membership/canonical";
import { isSupabaseConfigured } from "@/lib/supabase/config";
import {
  MEMBERSHIP_UPDATED_EVENT,
  broadcastMembershipUpdated,
} from "@/services/membership-service";

export type PendingMembershipRequest = { plan: "premium" | "elite" };

type FireMembershipContextValue = {
  tier: FireMembershipTier;
  /** Access-oriented record (accessPlan) for feature gates. */
  record: FireMembershipRecord;
  /** Canonical SOT snapshot from user_profiles (plan display). */
  membership: CanonicalMembership;
  /** True while a server entitlement fetch is in flight (hub can show skeletons). */
  entitlementLoading: boolean;
  /** Anonymous / logged out → free + default record (not persisted). */
  refresh: () => void;
  /** @deprecated Demo tier mutation disabled when Supabase is configured — SOT is user_profiles. */
  setTierDemo: (tier: FireMembershipTier) => void;
  /** Pull server truth from MembershipService (/api/membership/entitlement → user_profiles). */
  syncServerEntitlement: () => Promise<CanonicalMembership | null>;
  /** Latest `membership_requests` row with status pending (UI only; never grants access). */
  pendingMembershipRequest: PendingMembershipRequest | null;
};

const FireMembershipContext = createContext<FireMembershipContextValue | null>(null);

function emptyMembership(userId = ""): CanonicalMembership {
  return deriveCanonicalMembership(null, userId);
}

function recordFromCanonical(canonical: CanonicalMembership): FireMembershipRecord {
  const base = defaultMembershipRecord();
  const paid = canonical.accessPlan === "premium" || canonical.accessPlan === "elite";
  return {
    ...base,
    tier: canonical.accessPlan,
    status: paid ? "active" : "none",
    currentPeriodEnd: paid ? canonical.membershipExpiry : null,
    trialEndsAt: null,
  };
}

export function FireMembershipProvider({ children }: { children: ReactNode }) {
  const { user, loading: authLoading, authReady } = useProductAuth();
  const [membership, setMembership] = useState<CanonicalMembership>(() => emptyMembership());
  const [pendingMembershipRequestState, setPendingMembershipRequestState] = useState<PendingMembershipRequest | null>(
    null,
  );
  const [tick, setTick] = useState(0);
  const [entitlementLoading, setEntitlementLoading] = useState(false);

  const refresh = useCallback(() => setTick((t) => t + 1), []);

  const syncServerEntitlement = useCallback(async (): Promise<CanonicalMembership | null> => {
    if (!user || authLoading || !authReady) {
      if (!user) {
        setMembership(emptyMembership());
        setPendingMembershipRequestState(null);
        return emptyMembership();
      }
      // Auth still bootstrapping — do not hit /api/membership/entitlement (avoids Unauthorized on /login).
      return null;
    }
    if (!isSupabaseConfigured()) {
      const local = emptyMembership(user.id);
      setMembership(local);
      return local;
    }
    setEntitlementLoading(true);
    try {
      const r = await fetch("/api/membership/entitlement", { credentials: "include", cache: "no-store" });
      // Load failure → keep previous membership. Never invent Free.
      // 401 means cookies are missing/expired — treat as soft miss, never surface as UI error.
      if (r.status === 401) return null;
      if (!r.ok) return null;
      const j = (await r.json()) as {
        loaded?: boolean;
        planType?: string;
        effectivePlan?: string;
        membershipStart?: string | null;
        membershipExpiry?: string | null;
        currentPeriodEnd?: string | null;
        suspendedAt?: string | null;
        archivedAt?: string | null;
        pendingMembershipRequest?: PendingMembershipRequest | null;
      };
      if (j.loaded === false) return null;
      setPendingMembershipRequestState(j.pendingMembershipRequest ?? null);

      const plan = j.planType === "premium" || j.planType === "elite" || j.planType === "free" ? j.planType : null;
      if (!plan) return null;

      const next = deriveCanonicalMembership(
        {
          id: user.id,
          membership_plan: plan,
          membership_start: j.membershipStart ?? null,
          membership_expiry: j.membershipExpiry ?? j.currentPeriodEnd ?? null,
          membership_suspended_at: j.suspendedAt ?? null,
          membership_archived_at: j.archivedAt ?? null,
        },
        user.id,
      );
      setMembership(next);

      // Purge legacy localStorage plan cache so stale Free/Elite mismatches cannot resurface.
      try {
        window.localStorage.removeItem("fire-nepal-membership-v1");
      } catch {
        /* ignore */
      }
      return next;
    } catch {
      /* offline / misconfigured */
      return null;
    } finally {
      setEntitlementLoading(false);
    }
  }, [user, authLoading, authReady]);

  useEffect(() => {
    let cancelled = false;
    queueMicrotask(() => {
      if (!cancelled) void syncServerEntitlement();
    });
    return () => {
      cancelled = true;
    };
  }, [syncServerEntitlement, tick]);

  useEffect(() => {
    const onUpdated = () => {
      void syncServerEntitlement();
    };
    window.addEventListener(MEMBERSHIP_UPDATED_EVENT, onUpdated);
    // Avoid refetch storms: only sync entitlement when the tab returns after being hidden,
    // not on every window focus (devtools, alt-tab flickers, etc.).
    let lastHiddenAt = 0;
    const onVis = () => {
      if (document.visibilityState === "hidden") {
        lastHiddenAt = Date.now();
        return;
      }
      if (lastHiddenAt > 0 && Date.now() - lastHiddenAt >= 60_000) {
        void syncServerEntitlement();
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener(MEMBERSHIP_UPDATED_EVENT, onUpdated);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [syncServerEntitlement]);

  const record = useMemo(() => recordFromCanonical(membership), [membership]);
  /** Feature-gate tier (free when suspended/archived/expired). Display plan is membership.plan. */
  const tier = membership.accessPlan;
  const pendingMembershipRequest = user ? pendingMembershipRequestState : null;

  const setTierDemo = useCallback(
    (next: FireMembershipTier) => {
      // Never write paid tiers locally when Supabase is the SOT.
      if (!user || isSupabaseConfigured()) return;
      setMembership(
        deriveCanonicalMembership(
          {
            id: user.id,
            membership_plan: next,
            membership_start: next === "free" ? null : new Date().toISOString(),
            membership_expiry:
              next === "free" ? null : new Date(Date.now() + 365 * 24 * 60 * 60 * 1000).toISOString(),
            membership_suspended_at: null,
            membership_archived_at: null,
          },
          user.id,
        ),
      );
      broadcastMembershipUpdated(user.id);
    },
    [user],
  );

  const value = useMemo<FireMembershipContextValue>(
    () => ({
      tier,
      record,
      membership,
      entitlementLoading,
      refresh,
      setTierDemo,
      syncServerEntitlement,
      pendingMembershipRequest,
    }),
    [
      tier,
      record,
      membership,
      entitlementLoading,
      refresh,
      setTierDemo,
      syncServerEntitlement,
      pendingMembershipRequest,
    ],
  );

  return <FireMembershipContext.Provider value={value}>{children}</FireMembershipContext.Provider>;
}

export function useFireMembership(): FireMembershipContextValue {
  const ctx = useContext(FireMembershipContext);
  if (!ctx) {
    throw new Error("useFireMembership must be used within FireMembershipProvider");
  }
  return ctx;
}
