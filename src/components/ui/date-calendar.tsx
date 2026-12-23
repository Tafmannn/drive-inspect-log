/**
 * The calendar DateInput opens. Ours rather than the device's own, which stays
 * open after a day is picked on some phones and browsers and can't be closed
 * by a page. Weeks start on Monday; month and year can be jumped to directly.
 */
import { enGB } from "date-fns/locale";
import { ChevronDown } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import { Calendar } from "@/components/ui/calendar";
import { cn } from "@/lib/utils";

const toDate = (iso: string | undefined) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso ?? "");
  return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])) : undefined;
};
const toIso = (d: Date) => [d.getFullYear(), String(d.getMonth() + 1).padStart(2, "0"), String(d.getDate()).padStart(2, "0")].join("-");

interface DateCalendarProps {
  value: string;
  min?: string;
  max?: string;
  canClear: boolean;
  /** YYYY-MM-DD, or "" to clear. */
  onPick: (iso: string) => void;
}

export function DateCalendar({ value, min, max, canClear, onPick }: DateCalendarProps) {
  const today = toIso(new Date());
  const selected = toDate(value);
  const from = toDate(min);
  const to = toDate(max);
  const inRange = (iso: string) => (!min || iso >= min) && (!max || iso <= max);
  const start = selected ?? (inRange(today) ? toDate(today) : to && max! < today ? to : from);
  const year = new Date().getFullYear();
  // Wide enough for dates of birth and licence expiry, and always for the date already set.
  const fromYear = from?.getFullYear() ?? Math.min(1930, selected?.getFullYear() ?? 1930);
  const toYear = to?.getFullYear() ?? Math.max(year + 20, selected?.getFullYear() ?? 0);

  return (
    <>
      <Calendar
        mode="single"
        initialFocus
        locale={enGB}
        weekStartsOn={1}
        captionLayout="dropdown-buttons"
        fromYear={fromYear}
        toYear={Math.max(fromYear, toYear)}
        defaultMonth={start}
        selected={selected}
        disabled={[...(from ? [{ before: from }] : []), ...(to ? [{ after: to }] : [])]}
        // Not onSelect: that reports a tap on the already chosen day as "nothing".
        onDayClick={(day, modifiers) => { if (!modifiers.disabled) onPick(toIso(day)); }}
        className="p-0"
        classNames={{
          caption: "relative flex h-10 items-center justify-center",
          caption_label: "inline-flex items-center gap-1 rounded-md px-1.5 py-1.5 text-sm font-semibold",
          caption_dropdowns: "flex gap-1",
          dropdown_month: "relative inline-flex items-center rounded-md focus-within:ring-2 focus-within:ring-ring",
          dropdown_year: "relative inline-flex items-center rounded-md focus-within:ring-2 focus-within:ring-ring",
          dropdown: "absolute inset-0 z-10 w-full cursor-pointer appearance-none bg-card text-base text-foreground opacity-0",
          vhidden: "sr-only",
          nav_button: cn(buttonVariants({ variant: "outline" }), "h-10 w-10 p-0"),
          nav_button_previous: "absolute left-0",
          nav_button_next: "absolute right-0",
          head_cell: "w-10 text-xs font-normal text-muted-foreground",
          row: "mt-1 flex w-full",
          cell: "h-10 w-10 p-0 text-center text-sm",
          day: cn(buttonVariants({ variant: "ghost" }), "h-10 w-10 rounded-full p-0 font-normal tabular-nums"),
          day_today: "font-semibold ring-1 ring-inset ring-primary",
          day_outside: "text-muted-foreground opacity-60",
          day_disabled: "text-muted-foreground opacity-40",
        }}
        components={{ IconDropdown: () => <ChevronDown className="h-3.5 w-3.5 text-muted-foreground" aria-hidden /> }}
      />
      <div className="mt-2 flex justify-between border-t pt-2">
        <Button type="button" variant="ghost" className="h-10 px-3 text-primary" disabled={!inRange(today)} onClick={() => onPick(today)}>Today</Button>
        {canClear && value && <Button type="button" variant="ghost" className="h-10 px-3" onClick={() => onPick("")}>Clear</Button>}
      </div>
    </>
  );
}
