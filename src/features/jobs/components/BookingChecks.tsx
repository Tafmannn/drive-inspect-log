import { ukDate } from "@/lib/formatDisplay";
import type { Job } from "@/lib/types";
import { bookingSectionForField } from "../bookingValidation";
import { WORKSPACE_SECTIONS, type WorkspaceSection } from "./JobFormWorkspace";

export function BookingGaps({ errors, focus }: Readonly<{
  errors: Record<string, string>;
  focus: (section: WorkspaceSection, errors: Record<string, string>) => void;
}>) {
  const entries = Object.entries(errors);
  if (!entries.length) return null;
  return <section aria-label="Outstanding booking checks" className="rounded-xl border bg-card p-3">
    <h2 className="font-semibold">{entries.length} {entries.length === 1 ? "field needs" : "fields need"} attention</h2>
    {WORKSPACE_SECTIONS.map(({ id, label }) => {
      const fields = entries.filter(([key]) => bookingSectionForField(key) === id);
      if (!fields.length) return null;
      return <div key={id} className="mt-3 border-t pt-2">
        <h3 className="text-xs font-medium text-muted-foreground">{label}</h3>
        {fields.map(([name, text]) => <button type="button" className="block min-h-11 w-full py-2 text-left text-sm text-primary" key={name}
          onClick={() => focus(id, { [name]: text })}>{text}</button>)}
      </div>;
    })}
  </section>;
}

type Schedule = Pick<Job, "job_date" | "pickup_time_from" | "earliest_delivery_date" | "driver_id" | "driver_name">;
export function ScheduleChanges({ original, values, driver, name }: Readonly<{
  original: Schedule; values: Record<string,string>; driver?: string | null; name?: string | null;
}>) {
  const changes: string[][] = [];
  for (const [key,label] of [["job_date","Collection date"],["pickup_time_from","Collection time"],["earliest_delivery_date","Earliest delivery"]] as const) {
    const format = (v?: string | null) => {
      if (!v) return "Not set";
      return key === "pickup_time_from" ? v.slice(0,5) : ukDate(v);
    };
    const before = format(original[key]), after = format(values[key]);
    if (before !== after) changes.push([label,before,after]);
  }
  if ((original.driver_id || "") !== (driver || "")) {
    changes.push(["Driver", original.driver_name || (original.driver_id ? "Assigned" : "Unassigned"), name || (driver ? "Assigned" : "Unassigned")]);
  }
  if (!changes.length) return null;
  return <section aria-label="Schedule changes" className="space-y-2 rounded-xl border bg-card p-4 text-sm">
    <h2 className="font-semibold">Schedule changes</h2>
    {changes.map(([label, before, after]) => <div key={label}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="break-words">{before} → <strong>{after}</strong></p>
    </div>)}
    <p>Check the driver’s next collection and any agreed delivery window before saving.</p>
  </section>;
}
