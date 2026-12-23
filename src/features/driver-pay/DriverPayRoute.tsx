import { Loader2 } from "lucide-react";
import { ControlShell, ControlHeader } from "@/features/control/components/shared/ControlShell";
import { useFeatureFlag } from "@/hooks/useFeatureFlag";
import { DriverPayWorkspace } from "./DriverPayWorkspace";

/**
 * /control/driver-pay entry. Renders the workspace only while the owner's
 * Driver Pay switch is on. The database refuses Driver Pay requests while it
 * is off too, so a stale tab cannot act on it.
 */
export function DriverPayRoute() {
  const { enabled, loading } = useFeatureFlag("DRIVER_PAY_ENABLED");
  if (loading && !enabled)
    return (
      <div className="flex justify-center py-10" role="status" aria-label="Loading Driver Pay">
        <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
      </div>
    );
  if (!enabled)
    return (
      <ControlShell>
        <ControlHeader title="Driver Pay & Settlements" subtitle="Switched off" />
        <p className="text-sm text-muted-foreground">
          Driver Pay is switched off. A super admin can turn it on in Super Admin → Settings → Feature switches.
        </p>
      </ControlShell>
    );
  return <DriverPayWorkspace />;
}
