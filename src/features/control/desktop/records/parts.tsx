/** Form and record pieces shared by the driver, customer and organisation pages. */
import { useId, type ReactNode } from "react";
import { cn } from "@/lib/utils";

/** What is saved, two to a row. Blank is said, not left as a gap. */
export function Details({ rows }: { rows: (readonly [label: string, value: ReactNode, /** Said when it is blank. */ blank?: string])[] }) {
  return (
    <dl className="grid grid-cols-2 gap-x-6 gap-y-3 text-[13px] leading-[18px]">
      {rows.map(([label, value, blank]) => (
        <div key={label} className="min-w-0">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className={cn("break-words", value ? "font-medium" : "text-muted-foreground")}>{value || blank || "Not added"}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Several of a short list, each on or off. */
export function Chips({ label, options, value, onToggle, tone }: { label: string; options: readonly string[]; value: string[]; onToggle: (v: string) => void; tone?: "no" }) {
  const id = useId();
  return (
    <div role="group" aria-labelledby={id} className="col-span-2 min-w-0">
      <p id={id} className="text-xs font-medium text-muted-foreground">{label}</p>
      <div className="mt-1.5 flex flex-wrap gap-1.5">
        {options.map((o) => {
          const on = value.includes(o);
          return (
            <button key={o} type="button" aria-pressed={on} onClick={() => onToggle(o)}
              className={cn("rounded-lg border px-2.5 py-1 text-[13px] leading-[18px] transition-colors", on ? (tone === "no" ? "border-destructive bg-danger-soft font-semibold text-destructive" : "border-primary bg-primary-soft font-semibold text-primary") : "text-muted-foreground hover:bg-muted hover:text-foreground")}>
              {o}
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function Tick({ label, hint, checked, onChange, disabled }: { label: string; hint?: string; checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <label className="flex min-w-0 items-start gap-2 text-[13px] leading-[18px]">
      <input type="checkbox" checked={checked} disabled={disabled} onChange={(e) => onChange(e.target.checked)} className="mt-px h-4 w-4 shrink-0 accent-primary" />
      <span className="min-w-0">{label}{hint && <span className="block text-xs text-muted-foreground">{hint}</span>}</span>
    </label>
  );
}

/** A form's save bar, which stays in view on a long page. */
export function SaveBar({ children }: { children: ReactNode }) {
  return <div className="sticky bottom-0 z-10 -mx-6 -mb-8 border-t bg-background/95 px-6 py-3 backdrop-blur">{children}</div>;
}
