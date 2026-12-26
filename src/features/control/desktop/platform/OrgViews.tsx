/** Organisations as a list, and one of them in the side panel. */
import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { dayLabel } from "@/lib/collectionDate";
import { Fact, Facts, Suggestion, quiet, small } from "../JobAdvice";
import { plural } from "../planTime";
import { lastSevenDays, stepsDone, type OrgLine } from "./orgHealth";
import { OrgTile, Pair, PanelSection, TableCard, WeekBars } from "./parts";
import { orgHref, TONE } from "./paths";

const usersText = (l: OrgLine) => (l.users == null ? "Users not loaded" : l.users ? plural(l.users, "user") : "No users yet");
const dayNames = (today: string) => lastSevenDays(today).map((d) => dayLabel(d, today) ?? d);

function SetUpBar({ line }: { line: OrgLine }) {
  const done = stepsDone(line.setUp);
  return (
    <>
      <span aria-hidden className="flex gap-1">{line.setUp.map((s) => <span key={s.label} className={cn("h-[5px] w-[26px] rounded-full", s.missing.length ? "bg-primary/20" : "bg-primary")} />)}</span>
      <span className="mt-1.5 block text-xs text-muted-foreground">{done === line.setUp.length ? "Complete" : `${done} of ${line.setUp.length} steps`}</span>
    </>
  );
}

function Needs({ line }: { line: OrgLine }) {
  const need = line.needs[0];
  if (!need) return <span className="text-muted-foreground">{line.checked ? "Nothing" : "Not fully checked"}</span>;
  const more = line.needs.length - 1;
  return (
    <>
      <span className={cn("block font-semibold", TONE[need.tone])}>{need.text}</span>
      {more > 0 && <span className="block text-xs text-muted-foreground">and {plural(more, "more thing")}</span>}
    </>
  );
}

export function OrgTable({ lines, today, selected, onSelect, side = "Most urgent first", empty }: { lines: OrgLine[]; today: string; selected: string | null; onSelect: (id: string) => void; side?: ReactNode; empty?: ReactNode }) {
  const days = dayNames(today);
  return (
    <TableCard
      title="Organisations" side={side} rows={lines} rowId={(l) => l.id} name={(l) => `Open ${l.name}`} href={(l) => orgHref(l.id)} selected={selected} onSelect={onSelect}
      empty={empty ?? "No organisations yet. Add the first one with New organisation, at the top of the page."}
      columns={[
        { label: "Organisation", width: "w-[33%]", cell: (l) => (
          <span className="flex items-center gap-3">
            <OrgTile line={l} />
            <span className="min-w-0"><span className="line-clamp-2 break-words text-sm font-semibold leading-[19px]">{l.name}</span><span className="block text-xs text-muted-foreground">{usersText(l)}</span></span>
          </span>
        ) },
        { label: "What it needs", cell: (l) => <Needs line={l} /> },
        { label: "Moves, last 7 days", width: "w-[172px]", className: "cc-plat__moves", cell: (l) => (l.moves
          ? <span className="flex items-end gap-3"><WeekBars counts={l.moves} days={days} /><span className="whitespace-nowrap leading-4"><span className="text-sm font-semibold tabular-nums">{l.moves[6]}</span> <span className="text-xs text-muted-foreground">today</span></span></span>
          : <span className="text-muted-foreground">Not loaded</span>) },
        { label: "Set-up", width: "w-[116px]", className: "cc-plat__setup", cell: (l) => <SetUpBar line={l} /> },
      ]}
    />
  );
}

export function OrgAdvice({ line }: { line: OrgLine }) {
  const need = line.needs[0];
  return (
    <>
      <h3 className="text-[15px] font-semibold leading-5">{need?.headline ?? (line.checked ? "Nothing needs you here" : "Nothing found so far")}</h3>
      {!line.checked && <p className="text-[13px] leading-[18px] text-muted-foreground">Some checks didn't load, so this isn't the full picture.</p>}
      <Facts>{line.facts.map((f) => <Fact key={f.text} tone={f.tone}>{f.text}</Fact>)}</Facts>
      {need && (
        <Suggestion title={need.advice.title} reason={need.advice.reason}>
          <Button asChild size="sm" className={small}><Link to={need.advice.to} state={need.advice.state}>{need.advice.button}</Link></Button>
        </Suggestion>
      )}
    </>
  );
}

export const SetUpList = ({ line }: { line: OrgLine }) => (
  <dl className="space-y-2">{line.setUp.map((s) => <Pair key={s.label} label={s.label} tone={s.missing.length ? "warning" : "success"}>{s.missing.length ? "To do" : "Done"}</Pair>)}</dl>
);

export const DocumentList = ({ line }: { line: OrgLine }) => (line.documents
  ? <dl className="space-y-2">{line.documents.map((d) => <Pair key={d.label} label={d.label} tone={d.tone}><span title={d.fileName ?? undefined}>{d.text}</span></Pair>)}</dl>
  : <p className="text-[13px] text-muted-foreground">Not loaded</p>);

export function OrgPanel({ line }: { line: OrgLine }) {
  const today = line.moves?.[6];
  return (
    <>
      <div className="flex items-center gap-3 px-5 py-[18px]">
        <OrgTile line={line} large />
        <div className="min-w-0 flex-1">
          <h2 className="line-clamp-2 break-words text-[17px] font-semibold leading-[22px]">{line.name}</h2>
          <p className="text-xs text-muted-foreground">{[usersText(line), today == null ? "" : `${plural(today, "move")} today`].filter(Boolean).join(", ")}</p>
        </div>
        <Button asChild variant="outline" size="sm" className={quiet}><Link to={orgHref(line.id)}>Open</Link></Button>
      </div>
      <PanelSection><OrgAdvice line={line} /></PanelSection>
      <PanelSection title="Set-up"><SetUpList line={line} /></PanelSection>
      <PanelSection title="Documents"><DocumentList line={line} /></PanelSection>
    </>
  );
}
