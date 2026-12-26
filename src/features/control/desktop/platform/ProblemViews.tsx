/** Problems the app recorded, as a list and one at a time in the side panel. */
import { useState, type ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import { cn } from "@/lib/utils";
import { dayLabel, ukToday } from "@/lib/collectionDate";
import { jobHref } from "../decisions";
import { quiet, Suggestion } from "../JobAdvice";
import { textLink } from "../job/parts";
import { plural } from "../planTime";
import { lastSevenDays } from "./orgHealth";
import { Pair, PanelSection, TableCard, WeekBars } from "./parts";
import { TONE } from "./paths";
import { nowText, technicalText, type Problem } from "./problems";
import { useJobRegs, useOrgNames, usePeople } from "./usePlatform";
import { listText, momentIn, sinceText } from "./when";

/** "Axentra, SG23 LWA", "Example Logistics, 3 jobs", "Sample Transport, 2 people". */
function useAffects(problems: Problem[]) {
  const orgName = useOrgNames();
  const regs = useJobRegs(problems.flatMap((p) => p.jobIds));
  return (p: Problem) => {
    const who = p.jobIds.length === 1 ? regs.get(p.jobIds[0]) ?? "1 job" : p.jobIds.length ? plural(p.jobIds.length, "job") : p.userIds.length ? plural(p.userIds.length, "person", "people") : "";
    return [p.orgId ? orgName(p.orgId) : p.userIds.length ? "No organisation" : "Someone not signed in", who].filter(Boolean).join(", ");
  };
}

export function ProblemTable({ title, side, problems, today, nowMs, selected, onSelect, empty, foot }: { title: string; side?: ReactNode; problems: Problem[]; today: string; nowMs: number; selected: string | null; onSelect: (key: string) => void; empty?: ReactNode; foot?: ReactNode }) {
  const affects = useAffects(problems);
  return (
    <TableCard
      title={title} side={side} rows={problems} rowId={(p) => p.key} name={(p) => p.kind.title} selected={selected} onSelect={onSelect} empty={empty} foot={foot}
      columns={[
        { label: "What happened", width: "w-[36%]", cell: (p) => <><span className="line-clamp-2 font-semibold">{p.kind.title}</span>{p.times > 1 && <span className="block text-xs text-muted-foreground">{p.times} times</span>}</> },
        { label: "Who it affects", cell: (p) => <span className="line-clamp-2 break-words">{affects(p)}</span> },
        { label: "Since", width: "w-[18%]", className: "cc-plat__since tabular-nums", cell: (p) => sinceText(p.first, today) },
        { label: "Now", width: "w-[22%]", cell: (p) => { const now = nowText(p, nowMs); return <span className={cn("font-semibold", TONE[now.tone])}>{now.text}</span>; } },
      ]}
    />
  );
}

export function ProblemPanel({ problem: p, today, nowMs }: { problem: Problem; today: string; nowMs: number }) {
  const { pathname } = useLocation();
  const [technical, setTechnical] = useState(false);
  const orgName = useOrgNames();
  const people = usePeople().data;
  const regs = useJobRegs(p.jobIds);
  const days = lastSevenDays(today);
  const now = nowText(p, nowMs);
  const names = p.userIds.map((id) => people?.find((x) => x.userId === id)?.name ?? "Someone no longer here");
  const details = technicalText(p);
  const copy = async () => {
    try { await navigator.clipboard.writeText(details); toast({ title: "Details copied" }); }
    catch { toast({ title: "Couldn't copy", description: "Select the text and copy it instead.", variant: "destructive" }); }
  };
  return (
    <>
      <div className="space-y-1 px-5 py-[18px]">
        <p className="text-xs text-muted-foreground">{p.orgId ? orgName(p.orgId) : p.userIds.length ? "No organisation" : "Someone not signed in"}</p>
        <h2 className="text-[17px] font-semibold leading-[23px]">{p.kind.title}</h2>
        <p className={cn("text-[13px] font-semibold leading-[18px]", TONE[now.tone])}>{now.text}</p>
      </div>
      <PanelSection>
        <p className="text-[13px] leading-[19px]">{p.kind.means ?? "The app recorded this but has no explanation for it yet. The details below are for whoever looks after the app."}</p>
        {p.kind.next && <Suggestion title={p.kind.next} />}
      </PanelSection>
      <PanelSection title="Last 7 days">
        <WeekBars noun="time" counts={days.map((d) => p.rows.filter((r) => ukToday(new Date(r.created_at)) === d).length)} days={days.map((d) => dayLabel(d, today) ?? d)} />
        <p className="text-[13px] leading-[18px] text-muted-foreground">
          {p.times === 1 ? `Once, ${momentIn(p.first, today)}.` : `${p.times} times. First ${momentIn(p.first, today)}, last ${momentIn(p.last, today)}.`}
        </p>
      </PanelSection>
      <PanelSection title="Who and where">
        <dl className="space-y-2">
          <Pair label="People">{names.length ? listText(names, 4) : "Not recorded"}</Pair>
          {p.jobIds.length > 0 && <Pair label={p.jobIds.length === 1 ? "Job" : "Jobs"}>
            {p.jobIds.slice(0, 5).map((id, i) => <span key={id}>{i > 0 && ", "}<Link to={jobHref(id, pathname)} className={textLink}>{regs.get(id) ?? "Open job"}</Link></span>)}{p.jobIds.length > 5 && ` and ${p.jobIds.length - 5} more`}
          </Pair>}
          {p.devices.length > 0 && <Pair label={p.devices.length === 1 ? "Device" : "Devices"}>{listText(p.devices, 3)}</Pair>}
        </dl>
      </PanelSection>
      <PanelSection>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" size="sm" className={quiet} aria-expanded={technical} onClick={() => setTechnical((t) => !t)}>{technical ? "Hide technical details" : "Technical details"}</Button>
          {technical && <Button type="button" variant="outline" size="sm" className={quiet} onClick={() => void copy()}>Copy</Button>}
        </div>
        {technical && <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-[10px] bg-muted p-3 font-sans text-xs leading-[17px]">{details}</pre>}
      </PanelSection>
    </>
  );
}
