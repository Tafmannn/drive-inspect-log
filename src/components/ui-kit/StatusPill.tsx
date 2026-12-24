import type { HTMLAttributes, ReactNode } from "react";
import { AlertTriangle, CheckCircle2, Circle, Info, XCircle } from "lucide-react";
import { cn } from "@/lib/utils";
import { TONE_CLASS } from "@/lib/statusTones";

export type StatusPillTone =
  | "neutral"
  | "info"
  | "success"
  | "warning"
  | "danger"
  | "advisory";

const toneStyles: Record<StatusPillTone, string> = {
  ...TONE_CLASS,
  advisory: "bg-accent/10 text-accent border-accent/20",
};

/** On the always-navy brand surfaces (headers, auth): light text on translucent tints. */
const darkSurfaceStyles: Record<StatusPillTone, string> = {
  neutral: "bg-white/10 text-white/80 border-white/15",
  info: "bg-sky-300/15 text-sky-100 border-sky-200/25",
  success: "bg-emerald-300/15 text-emerald-100 border-emerald-200/25",
  warning: "bg-amber-200/15 text-amber-100 border-amber-100/25",
  danger: "bg-red-300/15 text-red-100 border-red-200/25",
  advisory: "bg-violet-300/15 text-violet-100 border-violet-200/25",
};

const toneIcon: Record<StatusPillTone, typeof Info> = {
  neutral: Circle,
  info: Info,
  success: CheckCircle2,
  warning: AlertTriangle,
  danger: XCircle,
  advisory: Info,
};

/**
 * StatusPill — single source of truth for inline status / severity chips.
 * Semantic tokens only (see src/lib/statusTones.ts for which tone a state gets).
 *
 * - size "compact" (default): uppercase micro-label for dense tables and cards.
 * - size "standard": sentence-case 12px label with an icon, for detail views.
 * - surface "dark": for the navy brand surfaces.
 * - showIcon: adds the tone's default icon (always on for size "standard"), so
 *   meaning never depends on colour alone. Pass `icon` to override it.
 */
export function StatusPill({
  tone = "neutral",
  icon,
  showIcon,
  size = "compact",
  surface = "default",
  children,
  className,
  ...rest
}: {
  tone?: StatusPillTone;
  icon?: ReactNode;
  showIcon?: boolean;
  size?: "compact" | "standard";
  surface?: "default" | "dark";
  children: ReactNode;
  className?: string;
} & Omit<HTMLAttributes<HTMLSpanElement>, "children">) {
  const Icon = toneIcon[tone];
  const wantsIcon = icon !== undefined || showIcon || size === "standard";
  const iconNode = icon ?? (wantsIcon ? (
    <Icon className={size === "standard" ? "h-3.5 w-3.5 shrink-0" : "h-3 w-3 shrink-0"} strokeWidth={2.25} aria-hidden />
  ) : null);
  return (
    <span
      {...rest}
      className={cn(
        "inline-flex items-center gap-1 border font-semibold leading-none",
        size === "compact"
          ? "rounded-md px-1.5 py-1 text-[10px] uppercase tracking-wide"
          : "rounded-full px-2.5 py-1 text-xs",
        surface === "dark" ? darkSurfaceStyles[tone] : toneStyles[tone],
        className,
      )}
    >
      {iconNode}
      <span className="truncate max-w-[14rem]">{children}</span>
    </span>
  );
}
