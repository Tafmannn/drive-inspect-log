import type { ReactNode } from "react";
import { AlertCircle } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * InlineError — the one error treatment for the whole app.
 *
 * - `banner` (default): a soft-red card with a crimson left accent, a solid
 *   icon, an optional bold title and readable foreground body text. Use for
 *   save/load/send failures and blocking problems inside a form or panel.
 * - `field`: compact icon + text for a single field or control, placed
 *   directly under the input it describes.
 *
 * Always announces itself (`role="alert"` unless overridden). Red is kept for
 * the accent, icon and title so long messages stay comfortable to read.
 */
export function InlineError({
  title,
  children,
  action,
  variant = "banner",
  className,
  id,
  role = "alert",
  testId,
  surface = "default",
}: {
  title?: ReactNode;
  children?: ReactNode;
  /** Right-aligned (banner) or trailing slot, e.g. a Retry button. */
  action?: ReactNode;
  variant?: "banner" | "field";
  className?: string;
  id?: string;
  role?: "alert" | "status";
  testId?: string;
  /** "dark" for the always-navy auth screens, which ignore the theme. */
  surface?: "default" | "dark";
}) {
  const dark = surface === "dark";
  if (variant === "field") {
    return (
      <p
        id={id}
        role={role}
        data-testid={testId}
        className={cn("flex items-start gap-1.5 text-xs font-medium leading-snug text-destructive", className)}
      >
        <AlertCircle className="mt-px h-3.5 w-3.5 shrink-0" strokeWidth={2.25} aria-hidden />
        <span className="min-w-0 break-words">{children}</span>
      </p>
    );
  }

  return (
    <div
      id={id}
      role={role}
      data-testid={testId}
      className={cn(
        "relative flex items-start gap-3 overflow-hidden rounded-xl border py-3 pl-4 pr-3 text-sm",
        "before:absolute before:inset-y-0 before:left-0 before:w-1",
        dark
          ? "border-red-400/25 bg-red-500/10 before:bg-red-400"
          : "border-destructive/20 bg-danger-soft before:bg-destructive",
        className,
      )}
    >
      <AlertCircle className={cn("mt-px h-[18px] w-[18px] shrink-0", dark ? "text-red-300" : "text-destructive")} strokeWidth={2.25} aria-hidden />
      <div className="min-w-0 flex-1 space-y-0.5 break-words leading-snug">
        {title && <p className={cn("font-semibold", dark ? "text-red-200" : "text-destructive")}>{title}</p>}
        {children && <div className={dark ? "text-red-100" : "text-foreground/90"}>{children}</div>}
      </div>
      {action && <div className="shrink-0 self-center">{action}</div>}
    </div>
  );
}
