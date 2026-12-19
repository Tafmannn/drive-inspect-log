import { useEffect, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/context/AuthContext";
import { supabase } from "@/integrations/supabase/client";
import { resolveProfilePhotoUrl } from "@/lib/profilePhotoUtils";

/** Resolves a profile-photos storage path to a signed, displayable URL. */
export function useProfilePhotoUrl(path: string | null | undefined): string | null {
  const [signed, setSigned] = useState<{ path: string; url: string | null } | null>(null);

  useEffect(() => {
    if (!path) return;
    let cancelled = false;
    const refresh = async () => {
      const url = await resolveProfilePhotoUrl(path);
      if (!cancelled) setSigned({ path, url });
    };
    void refresh();
    // Refresh before the private one-hour URL expires; also on return from
    // background (mobile browsers throttle intervals when suspended).
    const timer = window.setInterval(refresh, 45 * 60 * 1000);
    const onVisible = () => { if (document.visibilityState === "visible") void refresh(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [path]);

  return path && signed?.path === path ? signed.url : null;
}

/** The logged-in user's own profile_photo_path, for display in chrome (topbar, self-profile). */
export function useOwnProfilePhotoPath() {
  const { user } = useAuth();
  return useQuery({
    queryKey: ["own-profile-photo-path", user?.id],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("user_profiles")
        .select("profile_photo_path")
        .eq("auth_user_id", user!.id)
        .maybeSingle();
      if (error) throw error;
      return data?.profile_photo_path ?? null;
    },
    enabled: !!user?.id,
    staleTime: 60_000,
  });
}
