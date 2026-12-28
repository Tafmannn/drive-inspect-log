import { EtaAlerts } from "../components/EtaAlerts";
/**
 * Command Center on a desktop (1024px and up). Phones and small tablets keep
 * the touch layout in ControlOverview.
 *
 * The page answers three things in order: how the day looks (briefing), where
 * every move is (plan), and what needs a person (decisions).
 */
import { useCallback, useMemo, useState } from "react";
import { RefreshCw } from "lucide-react";
import { ListLoadError } from "@/components/ListLoadError";
import { Button } from "@/components/ui/button";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { AttentionQueue } from "@/features/attention/components/AttentionQueue";
import { useAttentionData } from "@/features/attention/hooks/useAttentionData";
import type { AttentionFiltersState } from "@/features/attention/types/exceptionTypes";
import { cn } from "@/lib/utils";
import { AssignDriverModal } from "../components/AssignDriverModal";
import { useAdminKpis, usePodReviewQueue, useRecentCompleted } from "../hooks/useAdminControlData";
import { useAssignJobs } from "../hooks/useAssignJobs";
import type { PlacedJob } from "./dayPlan";
import { DecisionsPanel } from "./DecisionsPanel";
import { alertKind, briefing, buildDecisions, type Decision } from "./decisions";
import type { DriverFit } from "./driverFit";
import { PlanBoard } from "./PlanBoard";
import { useDayPlan } from "./useDayPlan";
import { useDriverFits } from "./useDriverFits";
import { WorkTable } from "./WorkTable";

const NO_FILTERS: AttentionFiltersState = { severity: "all", category: "all", orgId: "all", dateFrom: "", dateTo: "" };
type AlertView = { title: string; ids: Set<string> | null; handled: boolean };

export function DesktopOverview() {
  const day = useDayPlan();
  const { plan, staleIds, now } = day;
  const kpis = useAdminKpis();
  const pods = usePodReviewQueue();
  const done = useRecentCompleted();
  const attention = useAttentionData({ scope: "org", filters: NO_FILTERS });
  const assignJobs = useAssignJobs();
  const [picked, setPicked] = useState<string | null | undefined>(undefined); // undefined: open the first
  const [assignTarget, setAssignTarget] = useState<PlacedJob | null>(null);
  const [alertView, setAlertView] = useState<AlertView | null>(null);

  const exceptions = useMemo(() => attention.data?.exceptions ?? [], [attention.data]);
  const handled = attention.data?.acknowledgedExceptions ?? [];
  const podTotal = kpis.data?.podReview ?? pods.data?.length ?? 0;
  const nowMs = now.getTime();
  const decisions = useMemo(
    () => (plan ? buildDecisions({ plan, pods: pods.data ?? [], podTotal, exceptions, staleIds, nowMs }) : []),
    [plan, pods.data, podTotal, exceptions, staleIds, nowMs],
  );
  // A dealt-with decision leaves the list, and the next one opens in its place.
  const open = picked === null ? null : decisions.find((d) => d.id === picked) ?? decisions[0] ?? null;
  const target = open?.kind === "assign" ? open.job ?? null : null;
  const fits = useDriverFits(plan, target, day.driversChecked, day.driversFailed);
  const onBoard = target && plan?.jobs.some((j) => j.id === target.id) ? target : null;

  const assign = useCallback((jobs: PlacedJob[], fit: DriverFit) => {
    assignJobs.mutate({ jobs: jobs.map((j) => ({ id: j.id, reg: j.reg })), driver: { id: fit.driver.id, name: fit.driver.name } });
  }, [assignJobs]);
  const showAlerts = (which: Decision | "all" | "handled") => {
    if (which === "all") setAlertView({ title: "All alerts", ids: null, handled: false });
    else if (which === "handled") setAlertView({ title: "Handled alerts", ids: null, handled: true });
    else setAlertView({ title: which.title, ids: new Set(which.items?.map((i) => i.key)), handled: false });
  };
  const decisionFor = (job: PlacedJob) => decisions.find((d) => d.job?.id === job.id);

  const overdueInvoices = attention.data ? exceptions.filter((e) => alertKind(e.title) === "Completed job not invoiced").length : null;
  const words = plan ? briefing(plan, kpis.data ? podTotal : null, overdueInvoices) : null;
  const refreshing = day.isFetching || attention.isFetching;
  const refresh = () => { for (const q of [day, kpis, pods, done, attention]) void q.refetch(); };
  const shownAlerts = alertView?.handled ? handled : exceptions.filter((e) => !alertView?.ids || alertView.ids.has(e.id));

  return (
    <div className="flex min-h-full items-stretch">
      <div className="min-w-0 flex-1 space-y-4 px-6 pb-8 pt-[22px]">
        <header className="flex items-start gap-4">
          <div className="min-w-0 flex-1">
            <h1 className="sr-only">Command Center</h1>
            {words ? (
              <>
                <p className="max-w-[48ch] text-balance text-[26px] font-semibold leading-[33px] tracking-[-0.022em]">{words.headline}</p>
                {words.detail && <p className="mt-0.5 text-sm text-muted-foreground">{words.detail}</p>}
              </>
            ) : !day.isError && <Skeleton className="h-[66px] w-[420px] max-w-full" />}
          </div>
          <Button variant="ghost" size="sm" className="h-9 shrink-0 gap-1.5 text-[13px] leading-[18px] text-muted-foreground" onClick={refresh} disabled={refreshing}>
            <RefreshCw className={cn("h-3.5 w-3.5", refreshing && "motion-safe:animate-spin")} aria-hidden />
            {day.updatedAt ? `Updated ${new Date(day.updatedAt).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Europe/London" })}` : "Refresh"}
          </Button>
        </header>

        {day.isError && !plan ? (
          <div className="rounded-[14px] border bg-card [box-shadow:var(--shadow-card)]"><ListLoadError noun="today's plan" onRetry={day.refetch} /></div>
        ) : !plan || day.driversLoading ? (
          <Skeleton className="h-[360px] w-full rounded-[14px]" />
        ) : (
          <>
            {(day.isError || day.driversError) && (
              <p role="alert" className="rounded-[10px] bg-warning-soft px-4 py-2.5 text-[13px] leading-[18px]">
                {day.driversError ? "The driver list couldn't be loaded, so free drivers are missing below." : "This plan couldn't be refreshed. It shows the last version that loaded."}
              </p>
            )}
            <EtaAlerts plan={plan} />
            <PlanBoard
              plan={plan} target={onBoard} fits={fits} assigning={assignJobs.isPending}
              onAssign={(fit) => onBoard && assign([onBoard], fit)}
              hasDecision={(job) => !!decisionFor(job)}
              onPick={(job) => setPicked(decisionFor(job)?.id)}
            />
            <WorkTable plan={plan} done={done.data} doneLoading={done.isLoading} onRetryDone={() => void done.refetch()} />
          </>
        )}
      </div>

      <aside className="w-[320px] shrink-0 border-l bg-card min-[1380px]:w-[356px]">
        <div className="sticky top-0 h-[calc(100dvh-var(--cc-bar))] overflow-y-auto overscroll-contain">
          <DecisionsPanel
            decisions={decisions} openId={open?.id ?? null} onOpen={setPicked} plan={plan} fits={fits}
            actions={{ assign, assigning: assignJobs.isPending, chooseDriver: setAssignTarget, showAlerts }}
            loading={!plan ? !day.isError : attention.isLoading || pods.isLoading}
            alertsFailed={attention.isError || pods.isError} onRetryAlerts={() => { void attention.refetch(); void pods.refetch(); }}
            alertCount={exceptions.length} handledCount={handled.length}
          />
        </div>
      </aside>

      {assignTarget && (
        <AssignDriverModal
          open onOpenChange={(isOpen) => { if (!isOpen) setAssignTarget(null); }}
          jobId={assignTarget.id} jobRef={assignTarget.reg} currentDriverId={assignTarget.driverId}
        />
      )}
      <Sheet open={!!alertView} onOpenChange={(isOpen) => { if (!isOpen) setAlertView(null); }}>
        <SheetContent className="w-[480px] overflow-y-auto sm:max-w-[480px]">
          <SheetHeader className="mb-4 text-left">
            <SheetTitle>{alertView?.title}</SheetTitle>
            <SheetDescription>{alertView?.handled ? "Alerts that were acknowledged or snoozed." : "Open the record to fix it, or acknowledge or snooze the alert with a note."}</SheetDescription>
          </SheetHeader>
          <AttentionQueue exceptions={shownAlerts} showOrg={false} loading={attention.isLoading} acknowledged={alertView?.handled} />
        </SheetContent>
      </Sheet>
    </div>
  );
}
