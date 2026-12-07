import { useEffect, useId, useState, type ReactNode } from "react";
import { Car, MapPin, Flag, PoundSterling, ChevronRight, ChevronDown, CheckCircle2, LayoutGrid, ClipboardCheck } from "lucide-react";

import type { BookingSection } from "../bookingValidation";

export type WorkspaceSection = BookingSection;
export type WorkspaceView = "overview" | "review" | WorkspaceSection;
export const WORKSPACE_SECTIONS = [
  { id: "vehicle", label: "Vehicle", title: "Booking & vehicle", icon: Car },
  { id: "pickup", label: "Collection", title: "Collection", icon: MapPin },
  { id: "delivery", label: "Delivery", title: "Delivery", icon: Flag },
  { id: "operations", label: "Price & driver", title: "Route, price & driver", icon: PoundSterling },
] as const;

export { bookingSectionForField as sectionForField } from "../bookingValidation";

export function WorkspaceNav({ view, onChange, complete, confirmed }: Readonly<{
  view: WorkspaceView; onChange: (id: WorkspaceView) => void; complete: Record<WorkspaceSection, boolean>; confirmed: boolean;
}>) {
  return <nav aria-label="Booking sections" className="border-b bg-background">
    <div className="mx-auto grid max-w-3xl grid-cols-5 gap-1 px-3 py-2">
      {WORKSPACE_SECTIONS.map(({id,label,icon: Icon}) => <button key={id} type="button" onClick={() => onChange(id)}
        aria-current={view === id ? "step" : undefined} aria-label={label} aria-describedby={`section-status-${id}`}
        className={`relative flex min-w-0 min-h-12 flex-col items-center justify-center gap-1 rounded-lg px-1 py-1.5 text-[11px] font-medium leading-tight sm:text-sm ${view === id ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted"}`}>
        <span className="relative"><Icon className="h-4 w-4" aria-hidden="true" />{complete[id] && <CheckCircle2 aria-hidden="true" className="absolute -right-2 -top-1 h-3 w-3 rounded-full bg-background text-success" />}</span>
        <span>{label}</span><span id={`section-status-${id}`} className="sr-only">{complete[id] ? "Reviewed" : "Not yet reviewed"}</span>
      </button>)}
      <button type="button" disabled={!Object.values(complete).every(Boolean)} onClick={() => onChange("review")}
        aria-current={view === "review" ? "step" : undefined} aria-label="Final review step"
        className={`relative flex min-w-0 min-h-12 flex-col items-center justify-center gap-1 rounded-lg px-1 py-1.5 text-[11px] font-medium leading-tight sm:text-sm disabled:opacity-50 ${view === "review" ? "bg-primary/10 text-primary" : "text-muted-foreground hover:bg-muted"}`}>
        <span className="relative"><ClipboardCheck className="h-4 w-4" aria-hidden="true" />{confirmed && <CheckCircle2 aria-hidden="true" className="absolute -right-2 -top-1 h-3 w-3 rounded-full bg-background text-success" />}</span>
        <span>Review</span><span className="sr-only">{confirmed ? "Confirmed" : "Not yet confirmed"}</span>
      </button>
    </div>
  </nav>;
}

export function WorkspaceOverview({ summaries, complete, onChange, vehicleStatus }: Readonly<{
  summaries: Record<WorkspaceSection, { primary: string; secondary?: string }>;
  complete: Record<WorkspaceSection, boolean>; onChange: (id: WorkspaceView) => void; vehicleStatus: ReactNode;
}>) {
  return <section aria-label="Booking overview" className="space-y-3">
    <div className="flex items-center gap-2"><LayoutGrid className="h-5 w-5 text-primary" /><h2 className="text-lg font-semibold">Booking overview</h2></div>
    <p className="text-sm text-muted-foreground">Open any section to review or change its details.</p>
    {WORKSPACE_SECTIONS.map(({id,title,icon: Icon}) => <div key={id} className="rounded-xl border border-border bg-card p-3">
      <button type="button" onClick={() => onChange(id)} className="flex w-full items-start gap-3 text-left min-h-12" aria-label={`Edit ${title}`}>
        <span className="grid h-10 w-10 shrink-0 place-items-center rounded-lg bg-primary/10 text-primary"><Icon className="h-5 w-5" /></span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2"><span className="text-sm font-semibold">{title}</span><span className={`text-xs ${complete[id] ? "text-success" : "text-muted-foreground"}`}>{complete[id] ? "Reviewed" : "Review needed"}</span></span>
          <span className="mt-1 block break-words text-sm">{summaries[id].primary}</span>
          {summaries[id].secondary && <span className="mt-0.5 block break-words text-xs text-muted-foreground">{summaries[id].secondary}</span>}
        </span>
        <ChevronRight className="mt-2 h-4 w-4 shrink-0 text-muted-foreground" />
      </button>
      {id === "vehicle" && vehicleStatus}
    </div>)}
  </section>;
}

/** Keep optional inputs mounted for existing FormData, autosave and native validation. */
export function OptionalFields({ label, populated, forceOpen, children }: Readonly<{ label: string; populated?: boolean; forceOpen?: boolean; children: ReactNode }>) {
  const id = useId();
  const [open, setOpen] = useState(!!(populated || forceOpen));
  useEffect(() => { if (populated || forceOpen) setOpen(true); }, [populated, forceOpen]);
  return <details className="group rounded-lg border border-border" open={open} onToggle={e => setOpen(e.currentTarget.open)}>
    <summary aria-controls={id} className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-2 px-3 text-sm font-medium text-primary [&::-webkit-details-marker]:hidden">
      <span>{label}{populated && <span className="ml-2 text-xs font-normal text-muted-foreground">Entered</span>}</span>
      <ChevronDown className="h-4 w-4 group-open:rotate-180" aria-hidden="true" />
    </summary>
    <div id={id} className="space-y-3 border-t border-border p-3">{children}</div>
  </details>;
}
