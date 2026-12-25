/**
 * Two kinds of problem, one address each: what the app itself recorded going
 * wrong, and the alerts it raises about jobs, drivers and documents.
 */
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { AttentionException } from "@/features/attention/types/exceptionTypes";
import { useAcknowledgeException, type AckMode } from "@/features/attention/hooks/useAcknowledgeException";
import { useAddressSearch } from "@/hooks/useAddressSearch";
import { cn } from "@/lib/utils";
import { withFrom } from "../decisions";
import { quiet } from "../JobAdvice";
import { Go } from "../job/parts";
import { countWord, plural } from "../planTime";
import { alertAction, alertKinds, alertWords, canDealWith, findAlerts, hasStart, isUrgent, jobReference, type Since } from "./alerts";
import { Failed, Filter, Loading, Note, Page, PanelLoading, Pick, TableCard } from "./parts";
import { ProblemPanel, ProblemTable } from "./ProblemViews";
import { useJobRegs, useOrgRows, usePlatformAlerts, useProblems, useToday } from "./usePlatform";
import { agoText, momentIn } from "./when";

function Tabs({ on }: { on: "app" | "alerts" }) {
  const tabs = [["app", "In the app", "/super-admin/errors"], ["alerts", "On jobs and drivers", "/super-admin/attention"]] as const;
  return (
    <nav aria-label="Kinds of problem" className="flex rounded-[10px] bg-muted p-[3px]">
      {tabs.map(([key, label, to]) => (
        <Link key={key} to={to} aria-current={on === key ? "page" : undefined} className={cn("rounded-[7px] px-2.5 py-1 text-[13px] font-semibold leading-[18px] transition-colors", on === key ? "bg-card text-foreground shadow-sm" : "text-muted-foreground hover:text-foreground")}>{label}</Link>
      ))}
    </nav>
  );
}

export function PlatformProblems() {
  const { nowMs, today } = useToday();
  const { week, loaded, loading, failed, stale, full, retry } = useProblems();
  const [picked, setPicked] = useState<string | null>(null);
  const open = week.filter((p) => p.kind.effect === "open");
  const rest = week.filter((p) => p.kind.effect !== "open");
  const current = week.find((p) => p.key === picked) ?? week[0];
  const still = open.filter((p) => nowMs - Date.parse(p.last) < 3_600_000).length;
  const table = { today, nowMs, selected: current?.key ?? null, onSelect: setPicked };
  return (
    <Page
      title="Problems" panelLabel="Selected problem" tools={<Tabs on="app" />}
      detail={loaded ? (still ? `${countWord(still, true)} ${still === 1 ? "is" : "are"} still happening. Everything here is from the last 7 days.` : open.length ? "Nothing is happening right now. Everything here is from the last 7 days." : "Nothing in the last 7 days needs you.") : ""}
      missing={stale ? [{ text: "This list couldn't be refreshed. It shows the last version that loaded.", retry }] : []}
      panel={failed ? null : !loaded ? <PanelLoading /> : current ? <ProblemPanel key={current.key} problem={current} today={today} nowMs={nowMs} /> : null}
    >
      {full && <Note>There were more than 1,000 records in the last 7 days. Only the newest 1,000 are counted here.</Note>}
      {failed ? <Failed noun="problems" retry={retry} /> : loading ? <Loading rows={5} /> : <>
        <ProblemTable title="Worth a look" side="Repeats are grouped together" problems={open} empty="Nothing needs you. Anything the app dealt with by itself is listed below." {...table} />
        {rest.length > 0 && <ProblemTable title="Nothing to do" side="The app dealt with these, or nobody was affected" problems={rest} {...table} />}
      </>}
    </Page>
  );
}

/** The confirmation, in the same words as the buttons. */
const SAVED = { ack: "Marked as dealt with", snooze: "Hidden for a day", failed: "Couldn't save that" };

const SINCE: (readonly [Since, string])[] = [["any", "Any time"], ["today", "Last 24 hours"], ["week", "Last 7 days"], ["older", "Older than 7 days"]];

const jobName = (e: AttentionException, regs: ReadonlyMap<string, string>) => (e.jobId ? regs.get(e.jobId) ?? jobReference(e) ?? "1 job" : null);

function AlertTable({ title, alerts, regs, selected, onSelect, empty }: { title: string; alerts: AttentionException[]; regs: ReadonlyMap<string, string>; selected: string | null; onSelect: (id: string) => void; empty?: string }) {
  const { nowMs, today } = useToday();
  return (
    <TableCard
      title={title} rows={alerts} rowId={(e) => e.id} name={(e) => alertWords(e).title} selected={selected} onSelect={onSelect} empty={empty}
      columns={[
        { label: "What it is", width: "w-[46%]", cell: (e) => { const w = alertWords(e); return <><span className="line-clamp-2 font-semibold">{w.title}</span><span className="line-clamp-1 text-xs text-muted-foreground">{w.detail}</span></>; } },
        { label: "Job", width: "w-[16%]", cell: (e) => <span className={cn("break-words", !e.jobId && "text-muted-foreground")}>{jobName(e, regs) ?? "None"}</span> },
        { label: "Organisation", cell: (e) => <span className="line-clamp-2 break-words">{e.orgName ?? "Not recorded"}</span> },
        { label: "Since", width: "w-[104px]", className: "cc-plat__since", cell: (e) => <span className="text-muted-foreground">{hasStart(e) ? agoText(e.createdAt, nowMs, today) : ""}</span> },
      ]}
    />
  );
}

function AlertPanel({ alert, regs, handled }: { alert: AttentionException; regs: ReadonlyMap<string, string>; handled: boolean }) {
  const { today } = useToday();
  const { acknowledge, submitting } = useAcknowledgeException(SAVED);
  const [mode, setMode] = useState<AckMode | null>(null);
  const [note, setNote] = useState("");
  const words = alertWords(alert);
  const action = alertAction(alert);
  const job = [alert.jobId && regs.get(alert.jobId), jobReference(alert)].filter(Boolean).join(", ");
  return (
    <>
      <div className="space-y-1 border-b px-5 py-[18px]">
        <p className="text-xs text-muted-foreground">{[alert.orgName ?? "Organisation not recorded", job].filter(Boolean).join(", ")}</p>
        <h2 className="break-words text-[17px] font-semibold leading-[23px]">{words.title}</h2>
      </div>
      <div className="space-y-4 px-5 py-[18px] text-[13px] leading-[19px]">
        <p className="break-words">{words.detail}</p>
        {hasStart(alert) && <p className="text-muted-foreground">Since {momentIn(alert.createdAt, today)}</p>}
        <div className="flex flex-wrap gap-2">
          <Go to={withFrom(action.to, "/super-admin/attention")} main>{action.button}</Go>
          {!handled && canDealWith(alert) && <>
            <Button type="button" variant="outline" size="sm" className={quiet} aria-pressed={mode === "ack"} onClick={() => setMode("ack")}>Mark as dealt with</Button>
            <Button type="button" variant="outline" size="sm" className={quiet} aria-pressed={mode === "snooze"} onClick={() => setMode("snooze")}>Hide for a day</Button>
          </>}
        </div>
        {handled && <p className="text-muted-foreground">Someone has already dealt with this or hidden it for now.</p>}
        {mode && !handled && (
          <form className="space-y-2.5 rounded-[10px] bg-muted p-3" onSubmit={(e) => { e.preventDefault(); if (note.trim()) void acknowledge(alert, mode, note).then((ok) => { if (ok) { setMode(null); setNote(""); } }); }}>
            <label className="block space-y-1.5"><span className="font-semibold">{mode === "ack" ? "What was done?" : "Why hide it for a day?"}</span>
              <Textarea autoFocus rows={3} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} className="min-h-0 bg-card text-[13px]" />
            </label>
            <div className="flex gap-2">
              <Button type="submit" size="sm" className="h-[34px] min-h-0 rounded-md px-3 text-[13px] font-semibold" disabled={submitting || !note.trim()}>{submitting ? "Saving" : mode === "ack" ? "Mark as dealt with" : "Hide for a day"}</Button>
              <Button type="button" variant="outline" size="sm" className={quiet} onClick={() => setMode(null)}>Cancel</Button>
            </div>
          </form>
        )}
      </div>
    </>
  );
}

export function PlatformAlerts() {
  const { nowMs } = useToday();
  const { data, isLoading, isError, refetch } = usePlatformAlerts();
  const orgs = useOrgRows();
  const [params, setParams] = useSearchParams();
  const orgId = params.get("org") ?? "";
  const put = (changed: Record<string, string>) => {
    const next = Object.entries({ org: orgId, search, ...changed }).filter(([, v]) => v);
    setParams(Object.fromEntries(next), { replace: true });
  };
  const { search, setSearch } = useAddressSearch(params.get("search") ?? "", (term) => put({ search: term }));
  const [kind, setKind] = useState("");
  const [since, setSince] = useState<Since>("any");
  const [picked, setPicked] = useState<string | null>(null);
  const [showHandled, setShowHandled] = useState(false);

  const regs = useJobRegs([...(data?.exceptions ?? []), ...(data?.acknowledgedExceptions ?? [])].flatMap((e) => e.jobId ?? []));
  const by = { orgId, kind, since, search };
  const alerts = findAlerts(data?.exceptions ?? [], by, nowMs, regs);
  const handled = showHandled ? findAlerts(data?.acknowledgedExceptions ?? [], by, nowMs, regs) : [];
  const urgent = alerts.filter(isUrgent);
  const later = alerts.filter((e) => !isUrgent(e));
  const current = [...urgent, ...later, ...handled].find((e) => e.id === picked) ?? urgent[0] ?? later[0] ?? handled[0];
  const filtered = !!(orgId || kind || since !== "any" || search.trim());
  const clear = () => { setKind(""); setSince("any"); setSearch(""); setParams({}, { replace: true }); };
  const table = { regs, selected: current?.id ?? null, onSelect: setPicked };

  return (
    <Page
      title="Problems" panelLabel="Selected alert" tools={<Tabs on="alerts" />}
      detail={data ? (alerts.length ? `${plural(alerts.length, "alert")}${urgent.length ? `, ${urgent.length} urgent` : ""}${filtered ? ", with the filters on" : " across every organisation"}` : "") : ""}
      missing={isError && data ? [{ text: "Alerts couldn't be refreshed. This is the last list that loaded.", retry: refetch }]
        : data?.incomplete ? [{ text: "Some of the checks couldn't be loaded, so an alert may be missing here.", retry: refetch }] : []}
      panel={current ? <AlertPanel key={current.id} alert={current} regs={regs} handled={handled.includes(current)} /> : data ? (filtered ? undefined : null) : isError ? null : <PanelLoading />}
    >
      <div className="flex flex-wrap items-center gap-2">
        <Filter label="Filter alerts" value={search} onChange={setSearch} />
        <Pick label="Organisation" value={orgId} onChange={(org) => put({ org })} options={[["", "Every organisation"], ...(orgs.data ?? []).map((o) => [o.id, o.name] as const)]} />
        <Pick label="Kind of alert" value={kind} onChange={setKind} options={[["", "Every kind"], ...alertKinds]} />
        <Pick label="How long ago" value={since} onChange={(v) => setSince(v as Since)} options={SINCE} />
        {filtered && <Button type="button" variant="ghost" size="sm" className="h-[34px] min-h-0 rounded-md px-2.5 text-[13px]" onClick={clear}>Clear filters</Button>}
      </div>
      {isError && !data ? <Failed noun="alerts" retry={refetch} /> : isLoading || !data ? <Loading rows={6} /> : <>
        <AlertTable title="Urgent" alerts={urgent} empty={filtered ? "Nothing urgent matches the filters." : "Nothing urgent."} {...table} />
        {later.length > 0 && <AlertTable title="When you can" alerts={later} {...table} />}
        {data.acknowledgedCount > 0 && <Button type="button" variant="outline" size="sm" className={quiet} aria-expanded={showHandled} onClick={() => setShowHandled((s) => !s)}>{showHandled ? "Hide what's been dealt with" : `Show ${data.acknowledgedCount} dealt with or hidden`}</Button>}
        {showHandled && <AlertTable title="Dealt with or hidden" alerts={handled} empty="None match the filters." {...table} />}
      </>}
    </Page>
  );
}
