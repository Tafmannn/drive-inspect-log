import type { AppRole } from "@/context/AuthContext";
import type { FeatureFlagKey } from "@/lib/featureFlags";

/* ── Navigation ─────────────────────────────────────── */

export interface NavItem {
  label: string;
  path: string;
  icon: string; // lucide icon name
  /** Roles that may see this item. Empty = all authenticated. */
  requiredRoles?: AppRole[];
  /** Shown only while this owner feature switch is on. */
  featureFlag?: FeatureFlagKey;
}

export interface NavGroup {
  label: string;
  items: NavItem[];
  /** If set, only users with one of these roles see the group */
  requiredRoles?: AppRole[];
}

/* ── Page context ───────────────────────────────────── */

export interface ControlPageMeta {
  title: string;
  subtitle?: string;
}
