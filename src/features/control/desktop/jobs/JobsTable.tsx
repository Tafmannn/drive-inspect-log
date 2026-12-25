/**
 * One card of jobs. A click selects a job and shows it at the side; the
 * registration is a real link, so Enter opens the job and Ctrl or Cmd click
 * opens it in a new tab.
 */
import { memo, type MouseEvent } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Checkbox } from "@/components/ui/checkbox";
import { UKPlate } from "@/components/UKPlate";
import { cn } from "@/lib/utils";
import { jobHref } from "../decisions";
import { canGive, collectionCell, type JobLine, type StepTone } from "./jobLines";
import { MakeLogo } from "../records/MakeLogo";

const TONE: Record<StepTone, string> = { danger: "text-destructive", warning: "text-warning", info: "text-primary", muted: "text-foreground" };
const TH = "px-3 pb-2 text-left text-xs font-medium text-muted-foreground first:pl-4 last:pr-4";
const TD = "px-3 py-2.5 align-middle first:pl-4 last:pr-4";
const COLUMNS: [label: string, width: string, className?: string][] = [
  ["Vehicle", "w-[142px]"], ["What's next", "", "cc-jobs__next"], ["Journey", ""],
  ["Collection", "w-[108px]", "cc-jobs__collect"], ["Driver", "w-[14%]"], ["Client", "w-[13%]", "cc-jobs__client"],
];

export interface JobsTableProps {
  title?: string;
  note?: string;
  lines: JobLine[];
  today: string;
  from: string;
  selectedId: string | null;
  onSelect: (id: string) => void;
  /** Ticking is offered only when there is more than one job to give out. */
  ticks: { ids: ReadonlySet<string>; toggle: (id: string) => void } | null;
  /** The first card on the page names the columns. The rest keep the names for screen readers. */
  heads: boolean;
}

interface RowProps extends Pick<JobsTableProps, "today" | "from" | "onSelect"> {
  line: JobLine;
  selected: boolean;
  ticking: boolean;
  ticked: boolean;
  onTick?: (id: string) => void;
}

const TwoLines = ({ top, under }: { top: string; under: string }) => (
  <>
    <span className="block truncate" title={top}>{top}</span>
    {under && <span className="block truncate text-xs text-muted-foreground" title={under}>{under}</span>}
  </>
);

const Row = memo(function Row({ line, today, from, selected, onSelect, ticking, ticked, onTick }: RowProps) {
  const navigate = useNavigate();
  const { row, step } = line;
  const when = collectionCell(line, today);
  const href = jobHref(line.id, from);
  const client = row.client_company || row.client_name || null;
  const vehicle = [row.vehicle_make, row.vehicle_model].filter(Boolean).join(" ");
  const plainClick = (e: MouseEvent) => e.detail > 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey;
  return (
    <tr
      data-job={line.id} aria-current={selected ? "true" : undefined}
      onClick={(e) => { onSelect(line.id); e.currentTarget.querySelector<HTMLElement>("[data-job-link]")?.focus({ preventScroll: true }); }}
      onDoubleClick={() => navigate(href)}
      className={cn("scroll-my-4 cursor-pointer border-t transition-colors", selected ? "bg-primary-soft dark:bg-primary/10" : "hover:bg-muted/50")}
    >
      {ticking && (
        <td className={cn(TD, "pr-0")} onClick={(e) => e.stopPropagation()} onDoubleClick={(e) => e.stopPropagation()}>
          {canGive(line) && <Checkbox className="block" checked={ticked} onCheckedChange={() => onTick?.(line.id)} aria-label={`Select ${row.vehicle_reg}`} tabIndex={selected ? 0 : -1} />}
        </td>
      )}
      <td className={TD}>
        <Link
          to={href} tabIndex={selected ? 0 : -1} data-job-link aria-label={`Open ${row.vehicle_reg}`}
          onFocus={() => onSelect(line.id)} onClick={(e) => { if (plainClick(e)) e.preventDefault(); }}
          className="block w-fit max-w-full rounded-md"
        >
          <UKPlate reg={row.vehicle_reg} size="table" />
        </Link>
        {vehicle && <span className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground" title={vehicle}><MakeLogo make={row.vehicle_make} small /><span className="truncate">{vehicle}</span></span>}
      </td>
      <td className={TD}>
        <span className={cn("block truncate font-semibold", TONE[step.tone])} title={step.title}>{step.title}</span>
        {step.sub && <span className="block truncate text-xs text-muted-foreground" title={step.sub}>{step.sub}</span>}
      </td>
      <td className={TD}><TwoLines top={row.pickup_city} under={row.delivery_city} /></td>
      <td className={cn(TD, "cc-jobs__collect tabular-nums")}><TwoLines top={when.day} under={when.time} /></td>
      <td className={cn(TD, !line.driver && "text-muted-foreground")} title={line.driver ?? undefined}><span className="line-clamp-2 break-words">{line.driver ?? "No driver"}</span></td>
      <td className={cn(TD, "cc-jobs__client", !client && "text-muted-foreground")} title={client ?? undefined}><span className="line-clamp-2 break-words">{client ?? "Not set"}</span></td>
    </tr>
  );
});

export function JobsTable({ title, note, lines, today, from, selectedId, onSelect, ticks, heads }: JobsTableProps) {
  return (
    <section aria-label={title ?? "Jobs"} className="cc-jobs overflow-hidden rounded-[14px] border bg-card [box-shadow:var(--shadow-card)]">
      {title && (
        <header className="flex items-baseline gap-2 px-4 py-3.5">
          <h2 className="text-[15px] font-semibold leading-[22px] tracking-[-0.01em]">{title}</h2>
          <span className="text-[13px] font-semibold leading-[18px] tabular-nums text-muted-foreground">{lines.length}</span>
          {note && <p className="ml-1 text-[13px] leading-[18px] text-muted-foreground">{note}</p>}
        </header>
      )}
      <table className={cn("w-full table-fixed text-[13px] leading-[18px]", !title && "mt-3")}>
        <colgroup>
          {ticks && <col className="w-9" />}
          {COLUMNS.map(([label, width, className]) => <col key={label} className={cn(width, className)} />)}
        </colgroup>
        <thead className={heads ? undefined : "sr-only"}>
          <tr>
            {ticks && <th scope="col" className={TH}><span className="sr-only">Select</span></th>}
            {COLUMNS.map(([label, , className]) => <th key={label} scope="col" className={cn(TH, className)}>{label}</th>)}
          </tr>
        </thead>
        <tbody>
          {lines.map((line) => (
            <Row
              key={line.id} line={line} today={today} from={from} onSelect={onSelect} selected={line.id === selectedId}
              ticking={!!ticks} ticked={!!ticks?.ids.has(line.id)} onTick={ticks?.toggle}
            />
          ))}
        </tbody>
      </table>
    </section>
  );
}
