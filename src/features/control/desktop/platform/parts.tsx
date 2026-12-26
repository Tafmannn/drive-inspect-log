/** Shared pieces of the desktop Admin and Super Admin pages. */
import { useId, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Search } from "lucide-react";
import { Skeleton } from "@/components/ui/skeleton";
import { ListLoadError } from "@/components/ListLoadError";
import { cn } from "@/lib/utils";
import { AdminRow } from "../admin/AdminMenu";
import { inAdmin } from "../admin/paths";
import { useMenuRail } from "../useMenuRail";
import { inPlatform, TONE } from "./paths";
import { PlatformRow } from "./PlatformMenu";
import type { OrgLine, Tone } from "./orgHealth";
import type { Missing } from "./usePlatform";

/** The page, with an optional panel down the right for whatever is selected. */
export function Page({ title, detail, tools, missing = [], panel, panelLabel, children }: {
  title: string; detail?: ReactNode; tools?: ReactNode; missing?: Missing[]; panel?: ReactNode; panelLabel?: string; children?: ReactNode;
}) {
  const [rail] = useMenuRail();
  const { pathname } = useLocation();
  // Null means there is nothing to select, so there is no panel. While a filter finds nothing it is undefined, and the empty panel stays so the page does not jump.
  const beside = panelLabel && panel !== null && panel !== false;
  return (
    <div className={cn("flex items-stretch", beside && "min-h-full")}>
      <div className={cn("min-w-0 flex-1 space-y-4 px-6 pt-[22px]", children ? "pb-8" : "pb-4", !panelLabel && "max-w-[1128px]")}>
        <header>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
            <h1 className="min-w-[200px] max-w-[46ch] flex-1 text-balance break-words text-[26px] font-semibold leading-[33px] tracking-[-0.022em]">{title}</h1>
            {/* Buttons are a little taller than one line of the heading. The margin stops them moving it. */}
            {tools && <div className="-my-0.5 flex flex-wrap items-center gap-2">{tools}</div>}
          </div>
          {detail && <p className="mt-0.5 max-w-[80ch] text-sm text-muted-foreground" aria-live="polite">{detail}</p>}
        </header>
        {rail && (inPlatform(pathname) ? <PlatformRow /> : inAdmin(pathname) && <AdminRow />)}
        {missing.map((m) => <Note key={m.text} retry={m.retry}>{m.text}</Note>)}
        {children}
      </div>
      {beside && (
        <aside aria-label={panelLabel} className="w-[320px] shrink-0 border-l bg-card min-[1380px]:w-[356px]">
          <div className="sticky top-0 max-h-[calc(100dvh-var(--cc-bar))] overflow-y-auto overscroll-contain">{panel}</div>
        </aside>
      )}
    </div>
  );
}

export function Note({ children, retry }: { children: ReactNode; retry?: () => unknown }) {
  return (
    <p role="alert" className="rounded-[10px] bg-warning-soft px-4 py-2.5 text-[13px] leading-[18px]">
      {children}{retry && <> <button type="button" className="font-semibold text-primary hover:underline" onClick={() => void retry()}>Try again</button></>}
    </p>
  );
}

export const Loading = ({ rows = 4, row = "h-11" }: { rows?: number; row?: string }) => (
  <div aria-busy="true" className="space-y-2 rounded-[14px] border bg-card [box-shadow:var(--shadow-card)] p-4">{Array.from({ length: rows }, (_, i) => <Skeleton key={i} className={cn("w-full", row)} />)}</div>
);
export const Failed = ({ noun, retry }: { noun: string; retry: () => unknown }) => <div className="rounded-[14px] border bg-card [box-shadow:var(--shadow-card)]"><ListLoadError noun={noun} onRetry={retry} /></div>;
export const PanelLoading = () => <div aria-hidden className="space-y-3 p-5"><Skeleton className="h-11 w-44" /><Skeleton className="h-4 w-56" /><Skeleton className="mt-8 h-24 w-full" /></div>;

/** Two or three choices of which one is on, like All / Access and money. */
export function Choice<T extends string>({ label, options, value, onChange }: { label: string; options: readonly (readonly [T, string])[]; value: T; onChange: (v: T) => void }) {
  return (
    <div role="group" aria-label={label} className="flex rounded-[10px] bg-muted p-[3px]">
      {options.map(([key, text]) => (
        <button key={key} type="button" aria-pressed={value === key} onClick={() => onChange(key)}
          className={cn("rounded-[7px] px-2.5 py-1 text-[13px] font-semibold leading-[18px] transition-colors", value === key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>
          {text}
        </button>
      ))}
    </div>
  );
}

export function Filter({ label, value, onChange, wide }: { label: string; value: string; onChange: (v: string) => void; wide?: boolean }) {
  return (
    <label className="relative block">
      <span className="sr-only">{label}</span>
      <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
      <input
        type="search" value={value} placeholder={label} onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Escape") onChange(""); }}
        className={cn("h-[34px] rounded-md border border-input bg-card pl-8 pr-2.5 text-[13px] placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring", wide ? "w-[256px]" : "w-[210px]")}
      />
    </label>
  );
}

export function Pick({ label, value, onChange, options }: { label: string; value: string; onChange: (v: string) => void; options: (readonly [string, string])[] }) {
  return (
    <label>
      <span className="sr-only">{label}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className="h-[34px] max-w-[200px] rounded-md border border-input bg-card px-2.5 text-[13px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
        {options.map(([key, text]) => <option key={key} value={key}>{text}</option>)}
      </select>
    </label>
  );
}

export interface Column<T> { label: string; width?: string; className?: string; cell: (row: T) => ReactNode }
export interface TableProps<T> {
  title: string;
  side?: ReactNode;
  columns: Column<T>[];
  /** The column whose content takes the keyboard focus. */
  main?: number;
  rows: T[];
  rowId: (row: T) => string;
  /** Read out for the row, and where Enter or a double click goes when there is a page to open. */
  name: (row: T) => string;
  href?: (row: T) => string;
  selected: string | null;
  onSelect: (id: string) => void;
  empty?: ReactNode;
  foot?: ReactNode;
}

const TH = "px-3 pb-2 text-left text-xs font-medium text-muted-foreground first:pl-4 last:pr-4";
const TD = "px-3 py-2.5 align-middle first:pl-4 last:pr-4";

/** A card of rows. A click or the arrow keys select one, which shows it in the panel. */
export function TableCard<T>({ title, side, columns, main = 0, rows, rowId, name, href, selected, onSelect, empty, foot }: TableProps<T>) {
  const id = useId();
  const navigate = useNavigate();
  const body = useRef<HTMLTableSectionElement>(null);
  const at = rows.findIndex((r) => rowId(r) === selected);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const from = [...(body.current?.children ?? [])].findIndex((tr) => tr.contains(e.target as Node));
    const to = { ArrowDown: from + 1, ArrowUp: from - 1, Home: 0, End: rows.length - 1 }[e.key];
    if (to == null || from < 0) return;
    e.preventDefault();
    const row = rows[to];
    if (!row) return;
    onSelect(rowId(row));
    const tr = body.current?.children[to];
    tr?.querySelector<HTMLElement>("[data-row-main]")?.focus({ preventScroll: true });
    tr?.scrollIntoView?.({ block: "nearest" });
  };
  return (
    <section aria-labelledby={id} className="cc-plat overflow-hidden rounded-[14px] border bg-card [box-shadow:var(--shadow-card)]">
      <header className="flex min-h-[50px] flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4 py-2">
        <h2 id={id} className="text-[15px] font-semibold leading-[22px] tracking-[-0.01em]">{title}</h2>
        {side && <div className="text-xs text-muted-foreground">{side}</div>}
      </header>
      {rows.length ? (
        <table className="w-full table-fixed text-[13px] leading-[18px]">
          <colgroup>{columns.map((c) => <col key={c.label} className={cn(c.width, c.className)} />)}</colgroup>
          <thead><tr>{columns.map((c) => <th key={c.label} scope="col" className={cn(TH, c.className)}>{c.label}</th>)}</tr></thead>
          <tbody ref={body} onKeyDown={onKeyDown}>
            {rows.map((row, i) => {
              const key = rowId(row);
              const on = key === selected;
              const to = href?.(row);
              const focus = { "data-row-main": true, tabIndex: on || (at < 0 && i === 0) ? 0 : -1, "aria-label": name(row), onFocus: () => onSelect(key), className: "block max-w-full rounded-md text-left" };
              const plainClick = (e: MouseEvent) => e.detail > 0 && !e.metaKey && !e.ctrlKey && !e.shiftKey;
              return (
                <tr key={key} aria-current={on ? "true" : undefined}
                  onClick={(e) => { onSelect(key); e.currentTarget.querySelector<HTMLElement>("[data-row-main]")?.focus({ preventScroll: true }); }}
                  onDoubleClick={to ? () => navigate(to) : undefined}
                  className={cn("scroll-my-4 cursor-pointer border-t transition-colors", on ? "bg-primary-soft dark:bg-primary/10" : "hover:bg-muted/50")}>
                  {columns.map((c, n) => (
                    <td key={c.label} className={cn(TD, c.className)}>
                      {n !== main ? c.cell(row)
                        : to ? <Link to={to} {...focus} onClick={(e) => { if (plainClick(e)) e.preventDefault(); }}>{c.cell(row)}</Link>
                        : <button type="button" {...focus}>{c.cell(row)}</button>}
                    </td>
                  ))}
                </tr>
              );
            })}
          </tbody>
        </table>
      ) : <div className="border-t px-4 py-7 text-center text-[13px] text-muted-foreground">{empty}</div>}
      {foot && <div className="border-t px-4 py-2.5 text-[13px]">{foot}</div>}
    </section>
  );
}

/** The organisation's logo, or its initials until it has one that loads. */
export function OrgTile({ line, large }: { line: Pick<OrgLine, "initials" | "org">; large?: boolean }) {
  const [broken, setBroken] = useState<string | null>(null);
  const logo = line.org.logo_url?.trim() || null;
  const size = large ? "h-11 w-11 rounded-[11px] text-base" : "h-9 w-9 rounded-[9px] text-sm";
  if (logo && broken !== logo) return <img src={logo} alt="" onError={() => setBroken(logo)} className={cn("shrink-0 border bg-white object-contain p-0.5", size)} />;
  return <span aria-hidden className={cn("cc-tile grid shrink-0 place-items-center font-semibold", size)}>{line.initials}</span>;
}

/** Moves on each of the last seven days. Today is the darker one. */
export function WeekBars({ counts, days, noun = "move" }: { counts: number[]; days: string[]; noun?: string }) {
  const top = Math.max(...counts, 1);
  const said = counts.map((n, i) => `${days[i]} ${n}`).join(", ");
  return (
    <span role="img" aria-label={`${noun}s on each of the last 7 days: ${said}`} className="flex h-6 items-end gap-[3px]">
      {counts.map((n, i) => (
        <span key={days[i]} title={`${days[i]}: ${n} ${noun}${n === 1 ? "" : "s"}`} className={cn("block w-[9px] rounded-t-[2px]", i === counts.length - 1 ? "bg-primary" : "bg-primary/25")} style={{ height: n ? Math.max(3, Math.round((n / top) * 24)) : 2 }} />
      ))}
    </span>
  );
}

export function PanelSection({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <section className="space-y-2.5 border-t px-5 py-[18px] first:border-t-0">
      {title && <h3 className="text-[15px] font-semibold leading-5">{title}</h3>}
      {children}
    </section>
  );
}

export const Pair = ({ label, children, tone, short }: { label: string; children: ReactNode; tone?: Tone; /** A word or two that stays whole beside a long label. */ short?: boolean }) => (
  <div className="flex items-baseline justify-between gap-3 text-[13px] leading-[18px]">
    <dt className="min-w-[72px] break-words">{label}</dt>
    <dd className={cn("break-words text-right font-semibold", short ? "shrink-0" : "min-w-0", tone && TONE[tone])}>{children}</dd>
  </div>
);

export function WasNow({ was, now }: { was: string | null; now: string }) {
  return (
    <dl className="overflow-hidden rounded-[10px] text-[13px] leading-[18px]">
      {was != null && <div className="flex gap-3 bg-muted px-3 py-2"><dt className="w-10 shrink-0 text-muted-foreground">Was</dt><dd className="min-w-0 break-words text-muted-foreground line-through">{was}</dd></div>}
      <div className="flex gap-3 bg-primary-soft px-3 py-2"><dt className="w-10 shrink-0 text-muted-foreground">{was == null ? "Set to" : "Now"}</dt><dd className="min-w-0 break-words font-semibold">{now}</dd></div>
    </dl>
  );
}
