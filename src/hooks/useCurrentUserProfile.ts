"use client";

import { useCallback, useEffect, useState } from "react";
import { useProductAuth } from "@/contexts/ProductAuthContext";
import type { PremiumMemberProfileFields } from "@/lib/fire-premium-profile";
import { isDataImageUrl } from "@/lib/profile-avatar";
import { uploadProfileAvatar } from "@/lib/profile-avatar-upload-client";
import { getSupabaseBrowserClient } from "@/lib/supabase/browser-client";
import { getCurrentUserProfile, saveCurrentUserProfile } from "@/services/user-profile-supabase";

export const CURRENT_USER_PROFILE_UPDATED_EVENT = "fn-current-user-profile-updated";

export function useCurrentUserProfile(): {
  profile: PremiumMemberProfileFields | null;
  loading: boolean;
  error: string | null;
  reloadProfile: () => Promise<PremiumMemberProfileFields | null>;
  saveProfile: (fields: PremiumMemberProfileFields) => Promise<PremiumMemberProfileFields>;
} {
  const { user } = useProductAuth();
  const [profile, setProfile] = useState<PremiumMemberProfileFields | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const reloadProfile = useCallback(async () => {
    if (!user) {
      setProfile(null);
      setError(null);
      setLoading(false);
      return null;
    }
    setLoading(true);
    setError(null);
    try {
      const next = await getCurrentUserProfile(getSupabaseBrowserClient(), user.id);
      setProfile(next);
      return next;
    } catch (e) {
      const message = e instanceof Error ? e.message : "Could not load profile.";
      setError(message);
      setProfile(null);
      return null;
    } finally {
      setLoading(false);
    }
  }, [user]);

  const saveProfile = useCallback(
    async (fields: PremiumMemberProfileFields) => {
      if (!user) throw new Error("Sign in to save your profile.");
      let nextFields = fields;
      const avatarDataUrl = fields.avatarDataUrl;
      if (avatarDataUrl && isDataImageUrl(avatarDataUrl)) {
        const avatarUrl = await uploadProfileAvatar(avatarDataUrl);
        nextFields = { ...fields, avatarDataUrl: avatarUrl };
      }
      const next = await saveCurrentUserProfile(getSupabaseBrowserClient(), user.id, nextFields);
      setProfile(next);
      setError(null);
      window.dispatchEvent(new CustomEvent(CURRENT_USER_PROFILE_UPDATED_EVENT, { detail: next }));
      return next;
    },
    [user],
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      if (!user) {
        setProfile(null);
        setError(null);
        setLoading(false);
        return;
      }
      setLoading(true);
      setError(null);
      try {
        const next = await getCurrentUserProfile(getSupabaseBrowserClient(), user.id);
        if (!cancelled) setProfile(next);
      } catch (e) {
        if (!cancelled) {
          setProfile(null);
          setError(e instanceof Error ? e.message : "Could not load profile.");
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [user]);

  useEffect(() => {
    const onUpdated = (event: Event) => {
      const detail = (event as CustomEvent<PremiumMemberProfileFields>).detail;
      if (detail) {
        setProfile(detail);
        setError(null);
      } else void reloadProfile();
    };
    window.addEventListener(CURRENT_USER_PROFILE_UPDATED_EVENT, onUpdated);
    return () => window.removeEventListener(CURRENT_USER_PROFILE_UPDATED_EVENT, onUpdated);
  }, [reloadProfile]);

  return { profile, loading, error, reloadProfile, saveProfile };
}
