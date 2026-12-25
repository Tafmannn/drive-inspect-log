/**
 * Jobs on a desktop (1024px and up). Phones and small tablets keep the touch
 * layout in ControlJobs, with the same views, addresses and data.
 *
 * The list puts the jobs that need a person first. The selected job, and what
 * to do about it, stays open at the side while you move through the list.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useSearchParams } from "react-router-dom";
import { ArrowUpDown, ListOrdered, Search } from "lucide-react";
import { ListLoadError } from "@/components/ListLoadError";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { AbortQueueSection } from "@/features/abort/components/AbortQueueSection";
import { useEvidenceAckRealtime } from "@/hooks/useEvidenceAckRealtime";
import { useRefetchOnFocus } from "@/hooks/useRefetchOnFocus";
import { qk } from "@/lib/queryKeys";
import { AssignDriverModal } from "../../components/AssignDriverModal";
import { RunOrderModal } from "../../components/RunOrderModal";
import { useAssignJobs } from "../../hooks/useAssignJobs";
import { useControlJobs, type JobsFilter } from "../../hooks/useControlJobsData";
import { useResolveEvidence } from "../../hooks/useResolveEvidence";
import { jobsViewDef, jobsViewUrl, matchesJobSearch, resolveJobsView } from "../../pages/jobs/jobsView";
import type { PlacedJob } from "../dayPlan";
import { quiet } from "../JobAdvice";
import { plural } from "../planTime";
import { useDriverFits } from "../useDriverFits";
import { useMenuRail } from "../useMenuRail";
import { GiveJobsPanel } from "./GiveJobsPanel";
import { byUrgency, canGive, groupLines, type JobLine } from "./jobLines";
import { JobPanel } from "./JobPanel";
import { JobsTable } from "./JobsTable";
import { JobsViewsRow } from "./JobsViews";
import { useJobsWork } from "./useJobsWork";
import { VIEW_TEXT } from "./viewText";

type SortMode = NonNullable<JobsFilter["sort"]>;
const REFETCH_KEYS = [qk.jobs.adminQueues(), qk.jobs.adminQueueKpis(), ["jobs", "control", "list"]];
const LIST_LIMIT = 200; // useControlJobs reads this many
const SETTLE_MS = 250;

/** The job last looked at, so coming back from it finds the same place in the list. */
let lastSelected: string | null = null;

/** Follows a value once it has stopped changing. */
function useSettled<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const id = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(id);
  }, [value, ms]);
  return settled;
}

const typing = (target: EventTarget | null) => target instanceof HTMLElement && !!target.closest("input, textarea, select, [contenteditable=true], [role=dialog]");

/** The view and the filter live in the address, so links, Back and a refresh all return here. */
function useJobsAddress() {
  const [params, setParams] = useSearchParams();
  const view = resolveJobsView(params);
  const saved = params.get("search") ?? "";
  const url = jobsViewUrl(view, saved);
  // Old ?status= and ?filter= links become ?view=, without a history entry.
  useEffect(() => {
    const wanted = new URLSearchParams(url.split("?")[1] ?? "");
    if (wanted.toString() !== params.toString()) setParams(wanted, { replace: true });
  }, [url, params, setParams]);
  // The box keeps its own text, because an address change can land after the next key and lose it.
  // The address follows once typing pauses, and a link or Back that changes it wins.
  const [search, setSearch] = useState(saved);
  const written = useRef(saved);
  useEffect(() => {
    if (saved === written.current) return;
    written.current = saved;
    setSearch(saved);
  }, [saved]);
  useEffect(() => {
    if (search === written.current) return;
    const id = window.setTimeout(() => {
      written.current = search;
      setParams(new URLSearchParams(jobsViewUrl(view, search).split("?")[1] ?? ""), { replace: true });
    }, SETTLE_MS);
    return () => window.clearTimeout(id);
  }, [search, view, setParams]);
  return { view, search, url: jobsViewUrl(view, search), setSearch };
}

export function DesktopJobs() {
  const { view, search, url, setSearch } = useJobsAddress();
  const def = jobsViewDef(view);
  const [rail] = useMenuRail();
  const [sort, setSort] = useState<SortMode>("updated");
  const [selected, setSelected] = useState<string | null>(lastSelected);
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [assignTarget, setAssignTarget] = useState<{ id: string; ref: string; driverId: string | null } | null>(null);
  const [runOrderOpen, setRunOrderOpen] = useState(false);
  const listRef = useRef<HTMLDivElement>(null);
  const filterRef = useRef<HTMLInputElement>(null);

  const work = useJobsWork();
  const { queues, day, attention, plan, describe } = work;
  // The filter runs here over what was loaded, so typing sends nothing.
  const list = useControlJobs({ search: "", status: def.listStatus ?? "all", sort }, def.source === "list");
  useRefetchOnFocus(REFETCH_KEYS);
  useEvidenceAckRealtime();

  const loaded = useMemo(() => {
    if (def.source === "list") return list.data ? describe(list.data) : null;
    if (view === "attention") return work.lines?.filter((l) => l.step.group === "needs").sort(byUrgency) ?? null;
    if (view === "evidence") return work.lines?.filter((l) => l.evidenceOpen).sort(byUrgency) ?? null;
    return work.lines;
  }, [def.source, list.data, describe, view, work.lines]);
  const sections = useMemo(() => {
    const shown = (loaded ?? []).filter((l) => matchesJobSearch(l.row, search));
    if (view === "queues") return groupLines(shown);
    return shown.length ? [{ key: view, title: undefined, note: "", lines: shown }] : [];
  }, [loaded, search, view]);
  const lines = useMemo(() => sections.flatMap((s) => s.lines), [sections]);

  const current = lines.find((l) => l.id === selected) ?? lines[0] ?? null;
  const settledId = useSettled(current?.id ?? null, SETTLE_MS);
  const settled = settledId === (current?.id ?? null);
  const select = useCallback((id: string) => { lastSelected = id; setSelected(id); }, []);

  const givable = useMemo(() => lines.filter(canGive), [lines]);
  const giving = useMemo(
    () => givable.filter((l) => ticked.has(l.id)).map((l) => l.placed)
      .sort((a, b) => (a.jobDate ?? "9999").localeCompare(b.jobDate ?? "9999") || (a.startMin ?? 9999) - (b.startMin ?? 9999)),
    [givable, ticked],
  );
  const toggle = useCallback((id: string) => setTicked((prev) => {
    const next = new Set(prev);
    if (!next.delete(id)) next.add(id);
    return next;
  }), []);
  const ticks = useMemo(() => (givable.length > 1 ? { ids: ticked, toggle } : null), [givable.length, ticked, toggle]);

  const target = giving[0] ?? (settled && current?.decision?.kind === "assign" ? current.placed : null);
  const found = useDriverFits(plan, target, day.driversChecked, day.driversFailed);
  const fits = giving.length || settled ? found : { ...found, loading: true };
  const assignJobs = useAssignJobs();
  const { resolveEvidence, resolvingId } = useResolveEvidence();
  const actions = {
    assigning: assignJobs.isPending,
    assign: (jobs: PlacedJob[], fit: { driver: { id: string; name: string } }) => assignJobs.mutate(
      { jobs: jobs.map((j) => ({ id: j.id, reg: j.reg })), driver: { id: fit.driver.id, name: fit.driver.name } },
      { onSuccess: ({ done }) => setTicked((prev) => new Set([...prev].filter((id) => !done.some((j) => j.id === id)))) },
    ),
    chooseDriver: (job: PlacedJob) => setAssignTarget({ id: job.id, ref: job.reg, driverId: job.driverId }),
  };

  // Coming back from a job: bring its row into view, once.
  const placed = useRef(false);
  useEffect(() => {
    if (placed.current || !lines.length) return;
    placed.current = true;
    if (selected) listRef.current?.querySelector(`[data-job="${CSS.escape(selected)}"]`)?.scrollIntoView?.({ block: "center" });
  }, [lines, selected]);

  useEffect(() => {
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key !== "/" || e.metaKey || e.ctrlKey || e.altKey || typing(e.target)) return;
      e.preventDefault();
      filterRef.current?.focus();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const move = (to: JobLine | undefined) => {
    if (!to) return;
    select(to.id);
    const row = listRef.current?.querySelector(`[data-job="${CSS.escape(to.id)}"]`);
    row?.querySelector<HTMLElement>("[data-job-link]")?.focus({ preventScroll: true });
    row?.scrollIntoView?.({ block: "nearest" });
  };
  const onListKey = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey || !current) return;
    const at = lines.indexOf(current);
    const to = { ArrowDown: at + 1, ArrowUp: at - 1, Home: 0, End: lines.length - 1 }[e.key];
    if (to != null) { e.preventDefault(); move(lines[to]); }
    else if (e.key.toLowerCase() === "x" && ticks && canGive(current)) { e.preventDefault(); toggle(current.id); }
  };

  const source = def.source === "list" ? list : queues;
  const planMissing = day.isError || day.failing;
  const waiting = source.isLoading || (day.isLoading && !day.failing);
  const failed = !loaded && source.isError;
  const text = VIEW_TEXT[view];
  const count = lines.length;
  const filtered = !!search.trim();
  const byDate = def.source === "list" && sort === "date";
  const order = def.source === "queue" ? "sorted by who has to act next" : byDate ? "latest collection date first" : "last updated first";
  // What is missing from the list below, with a retry where one can help.
  const notes: { text: string; retry?: () => unknown }[] = [];
  if (loaded && !waiting) {
    if (planMissing) notes.push({ text: "Today's plan couldn't be loaded, so arrival times and lateness are missing.", retry: day.refetch });
    if (attention.isError) notes.push({ text: "Some checks couldn't be loaded, so signatures, prices and MOT may need attention without showing here.", retry: attention.refetch });
    if (source.isError) notes.push({ text: "This list couldn't be refreshed. It shows the last version that loaded.", retry: source.refetch });
    if (def.source === "queue" && queues.data?.truncated) notes.push({ text: "Only the 300 most recently updated jobs are checked here, so an older one may be missing." });
    if (def.source === "list" && (list.data?.length ?? 0) >= LIST_LIMIT) {
      notes.push({ text: `Only the ${LIST_LIMIT} ${byDate ? "with the latest collection dates" : "most recently updated"} are listed. Use the search at the top of the page to find any other job.` });
    }
  }

  const header = (
    <header className="flex flex-wrap items-start gap-x-3 gap-y-3">
      <div className="min-w-[200px] flex-1">
        <h1 className="text-[26px] font-semibold leading-[33px] tracking-[-0.022em]">{text.label}</h1>
        <p className="mt-0.5 min-h-5 text-sm text-muted-foreground" aria-live="polite">
          {def.source === "aborts" ? "Requests, fees and what has been settled" : loaded && !waiting && count ? `${plural(count, "job")}${filtered ? ` matching “${search.trim()}”` : ""}${count > 1 ? `, ${order}` : ""}` : ""}
        </p>
      </div>
      <div className="flex items-center gap-2">
        <label className="relative block">
          <span className="sr-only">Filter these jobs</span>
          <Search aria-hidden className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" />
          <input
            ref={filterRef} type="search" value={search} placeholder="Filter these jobs" onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Escape") { setSearch(""); e.currentTarget.blur(); } else if (e.key === "ArrowDown") { e.preventDefault(); move(current ?? undefined); } }}
            className="h-[34px] w-[190px] rounded-lg border bg-card pl-8 pr-2.5 text-[13px] placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          />
        </label>
        {def.source === "list" && (
          <Button variant="outline" size="sm" className={quiet} onClick={() => setSort((s) => (s === "updated" ? "date" : "updated"))}>
            <ArrowUpDown aria-hidden className="mr-1.5 h-3.5 w-3.5" />{byDate ? "By collection date" : "By last update"}
          </Button>
        )}
        <Button variant="outline" size="sm" className={quiet} onClick={() => setRunOrderOpen(true)}><ListOrdered aria-hidden className="mr-1.5 h-3.5 w-3.5" />Run order</Button>
      </div>
    </header>
  );

  return (
    <div className="flex min-h-full items-stretch">
      <div className="min-w-0 flex-1 space-y-4 px-6 pb-8 pt-[22px]">
        {header}
        {rail && <JobsViewsRow />}
        {def.source === "aborts" ? <AbortQueueSection search={search} /> : (
          <>
            {notes.map(({ text: note, retry }) => (
              <p key={note} role="alert" className="rounded-[10px] bg-warning-soft px-4 py-2.5 text-[13px] leading-[18px]">
                {note}{retry && <> <button type="button" className="font-semibold text-primary hover:underline" onClick={() => void retry()}>Try again</button></>}
              </p>
            ))}
            {failed ? (
              <div className="rounded-[14px] border bg-card"><ListLoadError noun="jobs" onRetry={() => source.refetch()} /></div>
            ) : !loaded || waiting ? (
              <div aria-busy="true" className="space-y-2 rounded-[14px] border bg-card p-4">{[0, 1, 2, 3, 4, 5].map((i) => <Skeleton key={i} className="h-11 w-full" />)}</div>
            ) : count === 0 ? (
              <div className="rounded-[14px] border bg-card px-6 py-12 text-center text-sm">
                {filtered ? (
                  <>
                    <p className="font-semibold">Nothing in {text.label.toLowerCase()} matches “{search.trim()}”</p>
                    <Button variant="outline" size="sm" className={`${quiet} mt-3`} onClick={() => setSearch("")}>Clear the filter</Button>
                  </>
                ) : (
                  <p className="text-muted-foreground">{view === "attention" && (attention.isLoading || attention.isError || planMissing) ? (attention.isLoading ? "Checking for anything that needs you." : "Nothing found in the checks that loaded.") : text.empty}</p>
                )}
              </div>
            ) : (
              <div ref={listRef} onKeyDown={onListKey} className="space-y-4">
                {sections.map((s, i) => (
                  <JobsTable key={s.key} title={s.title} note={s.note} lines={s.lines} today={work.today} from={url} heads={i === 0} selectedId={current?.id ?? null} onSelect={select} ticks={ticks} />
                ))}
                <p className="text-xs text-muted-foreground">
                  Use the up and down arrows to move through the list and Enter to open a job.{ticks && " Press X to select jobs with no driver and give them out together."}
                </p>
              </div>
            )}
          </>
        )}
      </div>

      {def.source !== "aborts" && (
        <aside aria-label="Selected job" className="w-[320px] shrink-0 border-l bg-card min-[1380px]:w-[356px]">
          <div className="sticky top-0 h-[calc(100dvh-var(--cc-bar))] overflow-y-auto overscroll-contain">
            {giving.length > 0 && plan ? (
              <GiveJobsPanel jobs={giving} plan={plan} fits={fits} actions={actions} onClear={() => setTicked(new Set())} />
            ) : current && !waiting ? (
              <JobPanel
                key={current.id} line={current} plan={plan} today={work.today} nowMs={work.nowMs} fits={fits} actions={actions} from={url} settled={settled}
                onChooseDriver={(l) => setAssignTarget({ id: l.id, ref: l.row.external_job_number || l.row.vehicle_reg, driverId: l.row.driver_id })}
                onResolve={(l) => void resolveEvidence(l.row)} resolving={resolvingId === current.id}
              />
            ) : (
              waiting && !failed && <div aria-hidden className="space-y-3 p-5"><Skeleton className="h-9 w-44" /><Skeleton className="h-4 w-56" /><Skeleton className="mt-8 h-24 w-full" /></div>
            )}
          </div>
        </aside>
      )}

      <RunOrderModal open={runOrderOpen} onOpenChange={setRunOrderOpen} />
      {assignTarget && (
        <AssignDriverModal
          open onOpenChange={(open) => { if (!open) setAssignTarget(null); }}
          jobId={assignTarget.id} jobRef={assignTarget.ref} currentDriverId={assignTarget.driverId}
        />
      )}
    </div>
  );
}
