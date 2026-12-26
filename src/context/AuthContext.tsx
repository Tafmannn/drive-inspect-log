import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useCallback,
  type ReactNode,
} from "react";
import { supabase } from "@/integrations/supabase/client";
import { preferredName } from "@/lib/preferredName";
import type { User as SupaUser, Session } from "@supabase/supabase-js";
import { roleSatisfies, rolesForProfileRole, type AppRole } from "@/lib/roleModel";

/* ── Feature toggle ──────────────────────────────────────────────────
 * VITE_ENABLE_AUTH=false is ONLY honoured in development mode.
 * In production, auth is always required regardless of env var value.
 * This prevents accidental deployment with auth disabled.
 */

const AUTH_ENABLED =
  typeof import.meta !== "undefined" &&
  (import.meta.env.DEV
    ? (import.meta.env.VITE_ENABLE_AUTH as string | undefined) !== "false"
    : true);

/* ── Public types ──────────────────────────────────────────────────── */

export type { AppRole };

export interface AppUser {
  id: string;
  name: string;
  email: string;
  roles: AppRole[];
  status: "active" | "inactive";
  /**
   * App-level account status from user_profiles. "unconfirmed" is the app's own: the
   * account couldn't be read yet, so nothing opens until it is.
   */
  accountStatus?: "pending_activation" | "active" | "suspended" | "unconfirmed";
}

interface AuthContextValue {
  authEnabled: boolean;
  /** Whether the initial session check has completed */
  authLoading: boolean;
  /** null when logged out (only meaningful when authEnabled) */
  user: AppUser | null;
  hasRole: (role: AppRole) => boolean;
  isAdminDriver: boolean;
  isAdmin: boolean;
  isSuperAdmin: boolean;
  canUseGallery: boolean;
  logout: () => Promise<void>;
  /** Reads the account again, e.g. from "Try again" after it couldn't be read. */
  recheckAccount: () => Promise<void>;
}

/* ── Helpers ───────────────────────────────────────────────────────── */

/** Role check with inheritance (SUPERADMIN ⊇ ADMIN ⊇ DRIVER); see lib/roleModel. */
export function hasRoleCheck(user: AppUser, role: AppRole): boolean {
  return roleSatisfies(user.roles, role);
}

export function isAdminDriverCheck(user: AppUser): boolean {
  return user.roles.includes("ADMIN") && user.roles.includes("DRIVER");
}

/**
 * Build a baseline AppUser from the Supabase session.
 *
 * SECURITY: This intentionally assigns ONLY the "DRIVER" role.
 * Privileged roles (ADMIN, SUPERADMIN) are added later in handleSession()
 * exclusively from the user_profiles table — never from JWT metadata —
 * so a tampered/stale JWT cannot escalate privileges.
 */
function deriveAppUser(supaUser: SupaUser): AppUser {
  const email = (supaUser.email ?? "").toLowerCase();
  return {
    id: supaUser.id,
    name:
      supaUser.user_metadata?.full_name ??
      supaUser.user_metadata?.name ??
      email.split("@")[0] ??
      "User",
    email,
    roles: ["DRIVER"],
    status: "active",
  };
}

function buildDevUser(roles: AppRole[]): AppUser {
  return {
    id:
      roles.includes("ADMIN") || roles.includes("SUPERADMIN")
        ? "default-admin"
        : "default-driver",
    name: roles.includes("SUPERADMIN")
      ? "SuperAdmin"
      : roles.includes("ADMIN")
        ? "Admin"
        : "Driver",
    email: "",
    roles,
    status: "active",
  };
}

function buildContextValue(
  user: AppUser | null,
  loading: boolean,
  logoutFn: () => Promise<void>,
  recheckAccount: () => Promise<void> = async () => {},
): AuthContextValue {
  const safeUser = user;
  const isAdmin = safeUser ? hasRoleCheck(safeUser, "ADMIN") : false;
  const isSuperAdmin = safeUser?.roles.includes("SUPERADMIN") ?? false;

  return {
    authEnabled: AUTH_ENABLED,
    authLoading: loading,
    user: safeUser,
    hasRole: (role) => (safeUser ? hasRoleCheck(safeUser, role) : false),
    isAdminDriver: safeUser ? isAdminDriverCheck(safeUser) : false,
    isAdmin,
    isSuperAdmin,
    canUseGallery: isAdmin,
    logout: logoutFn,
    recheckAccount,
  };
}

/* ── Context ───────────────────────────────────────────────────────── */

const AuthContext = createContext<AuthContextValue>({
  authEnabled: false,
  authLoading: true,
  user: null,
  hasRole: () => false,
  isAdminDriver: false,
  isAdmin: false,
  isSuperAdmin: false,
  canUseGallery: false,
  logout: async () => {},
  recheckAccount: async () => {},
});

/* ── Provider ──────────────────────────────────────────────────────── */

export function AuthProvider({
  children,
  overrideRoles,
}: {
  children: ReactNode;
  overrideRoles?: AppRole[];
}) {
  /* ─ DEV / AUTH_ENABLED=false path ─ */
  if (!AUTH_ENABLED) {
    const roles = overrideRoles ?? ["DRIVER"];
    const devUser = buildDevUser(roles);
    const value = buildContextValue(devUser, false, async () => {});
    return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
  }

  /* ─ REAL AUTH path ─ */
  return <RealAuthProvider>{children}</RealAuthProvider>;
}

function RealAuthProvider({ children }: { children: ReactNode }) {
  const [appUser, setAppUser] = useState<AppUser | null>(null);
  const [loading, setLoading] = useState(true);
  /** Who is signed in now, so a slow read can't bring back someone who has left. */
  const signedInAs = useRef<string | null>(null);

  const handleSession = useCallback(async (session: Session | null) => {
    signedInAs.current = session?.user?.id ?? null;
    if (session?.user) {
      let user = deriveAppUser(session.user), confirmed = true;
      // SECURITY: user_profiles is the SOLE authoritative source for ADMIN/SUPERADMIN.
      // Never trust JWT metadata for privileged roles — it can be stale or tampered.
      try {
        const { data, error } = await (supabase as any)
          .from("user_profiles")
          .select("account_status, role, display_name, first_name, full_name")
          .eq("auth_user_id", session.user.id)
          .maybeSingle();
        if (error) throw error;
        if (data?.account_status) {
          user.accountStatus = data.account_status as AppUser["accountStatus"];
        }
        // Greet people by their preferred name, not their email handle.
        if (data) user.name = preferredName(data, user.name);
        if (data?.role) {
          // Expanded with inheritance: super_admin → SUPERADMIN+ADMIN+DRIVER,
          // admin → ADMIN+DRIVER, client → CLIENT only (never staff roles),
          // anything unknown → DRIVER (fail closed).
          user.roles = rolesForProfileRole(data.role);
        }
      } catch {
        // Fail-closed: a failed lookup never grants anything, and opens nothing by itself.
        user = { ...deriveAppUser(session.user), accountStatus: "unconfirmed" };
        confirmed = false;
      }
      if (signedInAs.current !== user.id) return;
      // This runs again each time someone returns to the app. When it fails, what was
      // last confirmed for the same person stands: their role, and any suspension.
      setAppUser((last) => (!confirmed && last?.id === user.id ? last : user));
    } else {
      setAppUser(null);
    }
  }, []);

  useEffect(() => {
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((_event, session) => {
      handleSession(session).then(() => setLoading(false));
    });

    supabase.auth.getSession().then(({ data: { session } }) => {
      handleSession(session).then(() => setLoading(false));
    });

    return () => subscription.unsubscribe();
  }, [handleSession]);

  const logout = useCallback(async () => {
    await supabase.auth.signOut();
    signedInAs.current = null;
    setAppUser(null);
  }, []);

  const recheckAccount = useCallback(async () => {
    const { data: { session } } = await supabase.auth.getSession();
    // No session here can just mean it couldn't be renewed; a real sign-out has its own event.
    if (session) await handleSession(session);
  }, [handleSession]);

  const value = useMemo(
    () => buildContextValue(appUser, loading, logout, recheckAccount),
    [appUser, loading, logout, recheckAccount],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

/* ── Hook ──────────────────────────────────────────────────────────── */

export function useAuth() {
  return useContext(AuthContext);
}

// Legacy compat
export type UserRole = "driver" | "admin";
