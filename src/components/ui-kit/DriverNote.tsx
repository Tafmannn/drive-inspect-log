import type { ReactNode } from "react";
import { MessageSquareText, type LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * DriverNote — makes optional notes (pickup/delivery notes, access notes, job
 * notes, inspection notes) stand out instead of reading as grey small print.
 * Cobalt-tinted card with a brand-blue accent, a labelled header and full-
 * contrast body text. Informational, never alarming: problems use InlineError.
 */
export function DriverNote({
  label = "Note",
  icon: Icon = MessageSquareText,
  children,
  className,
}: {
  label?: ReactNode;
  icon?: LucideIcon;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "relative overflow-hidden rounded-xl border border-primary/15 bg-primary-soft py-2.5 pl-4 pr-3",
        "before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-primary",
        className,
      )}
    >
      <p className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wide text-primary">
        <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden />
        {label}
      </p>
      <div className="mt-1 whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground">{children}</div>
    </div>
  );
}
