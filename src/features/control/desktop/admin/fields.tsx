/** Form pieces for the desktop Admin pages. */
import { useId, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DateInput } from "@/components/ui/date-input";
import { cn } from "@/lib/utils";
import { small } from "../JobAdvice";

const BOX = "mt-1 w-full rounded-lg border bg-card px-2.5 text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60";
const LABEL = "text-xs font-medium text-muted-foreground";
interface FieldProps { label: string; value: string; onChange: (v: string) => void; disabled?: boolean }

export function Field({ label, value, onChange, disabled, type = "text", required, className }: FieldProps & { type?: string; required?: boolean; className?: string }) {
  const id = useId();
  // The app's own date box, which reads DD/MM/YYYY whatever region the computer is set to.
  if (type === "date") return (
    <div className={cn("min-w-0", className)}>
      <label htmlFor={id} className="block"><span className={LABEL}>{label}{required && " (needed)"}</span></label>
      <DateInput id={id} value={value} disabled={disabled} required={required} onChange={(e) => onChange(e.target.value)} className={cn(BOX, "h-[34px] border-border py-0 md:text-[13px]")} />
    </div>
  );
  return (
    <label className={cn("block min-w-0", className)}>
      <span className={LABEL}>{label}{required && " (needed)"}</span>
      <input type={type} value={value} disabled={disabled} required={required} onChange={(e) => onChange(e.target.value)} className={cn(BOX, "h-[34px]")} />
    </label>
  );
}

export const LongField = ({ label, value, onChange, disabled }: FieldProps) => (
  <label className="block"><span className={LABEL}>{label}</span><textarea rows={3} value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={cn(BOX, "py-2 leading-[18px]")} /></label>
);

export const ChoiceField = ({ label, value, onChange, disabled, options }: FieldProps & { options: readonly (readonly [string, string])[] }) => (
  <label className="block min-w-0">
    <span className={LABEL}>{label}</span>
    <select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} className={cn(BOX, "h-[34px]")}>{options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}</select>
  </label>
);

export const FieldGroup = ({ title, children }: { title?: string; children: ReactNode }) => (
  <fieldset className="min-w-0 border-t pt-4 first:border-t-0 first:pt-0">
    {title && <legend className="float-left mb-3 w-full text-[13px] font-semibold leading-[18px]">{title}</legend>}
    <div className="clear-both grid grid-cols-2 gap-3">{children}</div>
  </fieldset>
);

/** Greyed until something is different, so it is clear whether there is anything to save. */
export function SaveRow({ label, changed, saving, disabled, onSave, onUndo }: { label: string; changed: boolean; saving: boolean; disabled?: boolean; onSave: () => void; onUndo: () => void }) {
  return (
    <div className="flex flex-wrap items-center gap-3">
      <Button type="button" size="sm" className={small} disabled={!changed || saving || disabled} onClick={onSave}>{saving && <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />}{label}</Button>
      {changed && !saving && <span className="text-[13px] text-muted-foreground">Not saved yet. <button type="button" className="font-semibold text-primary hover:underline" onClick={onUndo}>Undo changes</button></span>}
    </div>
  );
}
