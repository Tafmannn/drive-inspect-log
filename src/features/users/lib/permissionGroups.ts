/** Someone's permissions, grouped as the screens list them. */
import type { PermissionsData } from "@/lib/userLifecycleApi";

export type EffectiveState = "allow" | "deny" | "default_allow" | "default_deny";
export interface PermissionLine {
  key: string; label: string; description: string | null; is_sensitive: boolean;
  roleDefault: boolean; override: { grant_type: string } | null; effective: EffectiveState;
}

/** `all` is for super admins: nobody else is shown the sensitive ones. */
export function groupPermissions(data: PermissionsData | undefined, all: boolean): Record<string, PermissionLine[]> {
  const groups: Record<string, PermissionLine[]> = {};
  for (const perm of data?.catalog ?? []) {
    if (!all && perm.is_sensitive) continue;
    const roleDefault = data!.role_defaults[perm.key] ?? false;
    const override = data!.overrides[perm.key] ?? null;
    const effective: EffectiveState = override ? (override.grant_type === "allow" ? "allow" : "deny") : roleDefault ? "default_allow" : "default_deny";
    (groups[perm.category] ??= []).push({ key: perm.key, label: perm.label, description: perm.description, is_sensitive: perm.is_sensitive, roleDefault, override, effective });
  }
  return groups;
}
