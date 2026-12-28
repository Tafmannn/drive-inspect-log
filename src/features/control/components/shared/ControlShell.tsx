/**
 * ControlCenterShell — a reusable layout wrapper for control centre pages.
 * Handles consistent spacing, max-width, and section stacking.
 */
import { cn } from "@/lib/utils";

export function ControlShell({
  children,
  className,
}: {
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn("min-w-0 flex-1", className)}>
      <div className="mx-auto max-w-[1600px] p-4 max-lg:pb-[calc(1rem+env(safe-area-inset-bottom))] max-lg:pl-[max(1rem,env(safe-area-inset-left))] max-lg:pr-[max(1rem,env(safe-area-inset-right))] lg:p-6 space-y-4 lg:space-y-5">
        {children}
      </div>
    </div>
  );
}

/** Header strip for control pages with title + optional actions */
export function ControlHeader({
  title,
  subtitle,
  actions,
}: {
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-start justify-between gap-3 sm:flex-row sm:gap-4">
      <div className="min-w-0">
        <h1 className="text-xl lg:text-2xl font-semibold tracking-tight text-foreground break-words">
          {title}
        </h1>
        {subtitle && (
          <p className="mt-0.5 text-xs text-muted-foreground">{subtitle}</p>
        )}
      </div>
      {actions && <div className="flex max-w-full flex-wrap items-center gap-2 max-lg:[&_button]:min-h-11 max-lg:[&>div]:flex-wrap">{actions}</div>}
    </div>
  );
}

/** Section container with optional title */
export function ControlSection({
  id,
  title,
  description,
  actions,
  children,
  className,
  flush,
}: {
  /** DOM id — lets KPI tiles / links jump straight to this section. */
  id?: string;
  title?: string;
  description?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  className?: string;
  flush?: boolean;
}) {
  return (
    <section id={id} className={cn("rounded-xl border bg-card scroll-mt-4 max-lg:shadow-sm", flush ? "" : "p-4", className)}>
      {title && (
        <div className={cn("flex flex-wrap items-start justify-between gap-3", flush ? "px-4 pt-4" : "", "mb-3")}>
          <div className="min-w-0">
            <h2 className="text-sm font-semibold text-foreground">{title}</h2>
            {description && <p className="text-[11px] text-muted-foreground mt-0.5">{description}</p>}
          </div>
          {actions && <div className="flex max-w-full flex-wrap items-center gap-2 max-lg:[&_button]:min-h-11 max-lg:[&>div]:flex-wrap">{actions}</div>}
        </div>
      )}
      {children}
    </section>
  );
}
