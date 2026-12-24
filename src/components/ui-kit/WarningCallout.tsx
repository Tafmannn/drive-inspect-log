import type { ReactNode } from "react";
import { AlertTriangle, Info, ShieldAlert, CheckCircle2 } from "lucide-react";
import { cn } from "@/lib/utils";

export type WarningCalloutSeverity = "info" | "warning" | "critical" | "success";

const styles: Record<WarningCalloutSeverity, { wrap: string; icon: ReactNode }> = {
  info: {
    wrap: "border-primary/15 bg-primary-soft text-foreground before:bg-primary",
    icon: <Info className="h-3.5 w-3.5 text-primary mt-0.5 shrink-0" />,
  },
  warning: {
    wrap: "border-warning/25 bg-warning-soft text-foreground before:bg-warning",
    icon: <AlertTriangle className="h-3.5 w-3.5 text-warning mt-0.5 shrink-0" />,
  },
  critical: {
    wrap: "border-destructive/20 bg-danger-soft text-foreground before:bg-destructive",
    icon: <ShieldAlert className="h-3.5 w-3.5 text-destructive mt-0.5 shrink-0" strokeWidth={2.25} />,
  },
  success: {
    wrap: "border-success/25 bg-success-soft text-foreground before:bg-success",
    icon: <CheckCircle2 className="h-3.5 w-3.5 text-success mt-0.5 shrink-0" />,
  },
};

/**
 * WarningCallout — unified warning / info row. One consistent shape, one
 * severity scale. Use a list of these for multiple warnings.
 */
export function WarningCallout({
  severity = "warning",
  children,
  className,
  action,
}: {
  severity?: WarningCalloutSeverity;
  children: ReactNode;
  className?: string;
  /** Optional right-aligned slot (e.g. an admin override button). */
  action?: ReactNode;
}) {
  const s = styles[severity];
  return (
    <div
      className={cn(
        "relative flex items-start gap-2 overflow-hidden rounded-lg border py-2 pl-3.5 pr-2.5 text-xs leading-snug before:absolute before:inset-y-0 before:left-0 before:w-[3px]",
        s.wrap,
        className,
      )}
    >
      {s.icon}
      <div className="min-w-0 flex-1 break-words">{children}</div>
      {action && <div className="shrink-0 flex items-center">{action}</div>}
    </div>
  );
}
