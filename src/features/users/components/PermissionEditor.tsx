/**
 * PermissionEditor — grouped permission toggle UI for admin/super admin.
 */
import { useMemo } from "react";
import { useAuth } from "@/context/AuthContext";
import { usePermissions, useSetPermissionOverride } from "@/hooks/useUserManagement";
import { Loader2 } from "lucide-react";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Badge } from "@/components/ui/badge";
import { permissionNote, roleInWords, takesEffect } from "@/lib/permissionEffect";
import { groupPermissions, type EffectiveState } from "../lib/permissionGroups";

interface PermissionEditorProps {
  userId: string;
  userRole: string;
}

export function PermissionEditor({ userId, userRole }: PermissionEditorProps) {
  const { isSuperAdmin } = useAuth();
  const { data, isLoading } = usePermissions(userId);
  const setOverrideMutation = useSetPermissionOverride();

  // Non-super admins can't see sensitive permissions
  const grouped = useMemo(() => groupPermissions(data, isSuperAdmin), [data, isSuperAdmin]);

  if (isLoading) {
    return (
      <div className="flex justify-center py-6">
        <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
      </div>
    );
  }

  if (!data) return null;

  const categories = Object.keys(grouped).sort();

  function handleChange(permKey: string, value: string) {
    setOverrideMutation.mutate({
      userId,
      permissionKey: permKey,
      grantType: value as "allow" | "deny" | "default",
    });
  }

  return (
    <div className="space-y-4">
      <p className="text-[10px] text-muted-foreground">
        Default is what {roleInWords(userRole)} normally gets.
      </p>
      {/* Only some choices are enforced. Say which, rather than implying every
          one takes effect. See src/lib/permissionEffect.ts. */}
      <p
        role="note"
        className="text-[10px] rounded border border-warning/30 bg-warning-soft text-warning px-2 py-1.5"
      >
        {permissionNote(userRole, Object.values(grouped).flat())}
      </p>

      {categories.map((cat) => (
        <div key={cat} className="space-y-1.5">
          <h4 className="text-[11px] font-semibold text-foreground capitalize">{cat.replace(/_/g, " ")}</h4>
          <div className="space-y-1">
            {grouped[cat].map((perm) => {
              const currentValue = perm.override ? perm.override.grant_type : "default";

              return (
                <div
                  key={perm.key}
                  className="flex items-center justify-between gap-2 px-2 py-1.5 rounded hover:bg-muted/40"
                >
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-[11px] text-foreground">{perm.label}</span>
                      {perm.is_sensitive && (
                        <Badge variant="outline" className="text-[8px] px-1 py-0 h-3.5 text-warning border-warning/30">
                          sensitive
                        </Badge>
                      )}
                      <EffectiveBadge state={perm.effective} live={takesEffect(perm.key, userRole)} />
                    </div>
                    {perm.description && (
                      <p className="text-[9px] text-muted-foreground truncate">{perm.description}</p>
                    )}
                  </div>

                  <Select
                    value={currentValue}
                    onValueChange={(v) => handleChange(perm.key, v)}
                    disabled={setOverrideMutation.isPending}
                  >
                    <SelectTrigger className="h-11 sm:h-6 w-[90px] text-[10px]">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="default" className="text-[10px]">
                        Default ({perm.roleDefault ? "✓" : "✗"})
                      </SelectItem>
                      <SelectItem value="allow" className="text-[10px]">Allow</SelectItem>
                      <SelectItem value="deny" className="text-[10px]">Deny</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

/** "Recorded" marks a choice that is saved but changes nothing yet. */
function EffectiveBadge({ state, live }: { state: EffectiveState; live: boolean }) {
  const config: Record<EffectiveState, { label: string; className: string }> = {
    allow: { label: live ? "Allowed" : "Recorded allow", className: "bg-success/10 text-success" },
    deny: { label: live ? "Not allowed" : "Recorded deny", className: "bg-destructive/10 text-destructive" },
    default_allow: { label: "Role default: allow", className: "bg-muted text-muted-foreground" },
    default_deny: { label: "Role default: deny", className: "bg-muted text-muted-foreground" },
  };
  const c = config[state];
  return (
    <span className={`text-[9px] px-1 py-0 rounded font-medium ${c.className}`}>
      {c.label}
    </span>
  );
}
