/**
 * One job on a desktop (1024px and up), for admins. Phones, small tablets and
 * drivers keep the touch layout in pages/JobDetail.
 *
 * It answers three things in order: what state the job is in and what it needs
 * (headline and steps), what changed between pickup and delivery, and what it
 * made. What comes first depends on where the job has got to.
 */
import { isJobGone } from "@/lib/jobLoad";
import { useMemo, useState } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { AlertTriangle, ArrowLeft, Check } from "lucide-react";
import { EvidenceStatusBadges } from "@/components/EvidenceStatusBadges";
import { ListLoadError } from "@/components/ListLoadError";
import { Skeleton } from "@/components/ui/skeleton";
import { UKPlate } from "@/components/UKPlate";
import { AbortJobDialog } from "@/features/abort/components/AbortJobDialog";
import { AbortPanel } from "@/features/abort/components/AbortPanel";
import { JobMotCompliancePanel } from "@/features/jobs/components/JobMotCompliancePanel";
import { VehicleComplianceCard } from "@/features/jobs/components/VehicleComplianceCard";
import { deliveryRestrictions, MOT_ACTIVE_STATUSES } from "@/features/jobs/lib/jobPage";
import { useEvidenceOverrides } from "@/hooks/useEvidenceOverrides";
import { useJob } from "@/hooks/useJobs";
import { useSafeBack } from "@/hooks/useSafeBack";
import { cameFrom, childLink, resolveBackTarget } from "@/lib/navigationUtils";
import { JOB_STATUS } from "@/lib/statusConfig";
import { cn } from "@/lib/utils";
import { DesktopFrame } from "../DesktopFrame";
import { useNow } from "../useDayPlan";
import { ChecksCard, CheckList } from "./ChecksCard";
import { HandoverCard } from "./HandoverCard";
import { JobActions } from "./JobActions";
import { isDelivered, readJob, type DeskJob } from "./jobFacts";
import { JourneyCard } from "./JourneyCard";
import { compareMarks } from "./marks";
import { MoneyCard } from "./MoneyCard";
import { NextCard } from "./NextCard";
import { Act, Card } from "./parts";
import { PhotosCard } from "./PhotosCard";
import { DetailsCard, HistoryCard } from "./SideCards";
import { closingChecks, headline, pickupChecks, subline, timeline, unreadText, type TimelineStep } from "./story";
import { useJobMoney } from "./useJobMoney";
import { usePhotoUrls } from "./usePhotoUrls";
import { VehicleCard } from "./VehicleCard";
import { MakeLogo } from "../records/MakeLogo";

const HOME = "/control/jobs";
const PLACES: [RegExp, string][] = [[/^\/control\/?($|\?)/, "Command Center"], [/^\/control\/jobs/, "jobs"], [/^\/control\/driver-pay/, "Driver Pay"], [/^\/jobs\/master/, "all jobs"], [/^\/control\/pod-review/, "POD review"], [/^\/super-admin\/jobs/, "job corrections"], [/^\/super-admin\/(errors|attention)/, "problems"], [/^\/super-admin\/audit/, "changes"], [/^\/(control\/)?super-admin/, "Super Admin"]];

function Back() {
  const [params] = useSearchParams();
  const target = resolveBackTarget(params, "");
  const goBack = useSafeBack(HOME, params);
  const { state } = useLocation();
  const look = "inline-flex items-center gap-1.5 text-[13px] font-semibold leading-[18px] text-primary hover:underline";
  const name = PLACES.find(([where]) => where.test(target))?.[1];
  // With nowhere named, Back is wherever the person was, so it only says "Back".
  return target
    ? <Link to={target} className={look} onClick={(e) => { if (cameFrom(state, target) && !e.metaKey && !e.ctrlKey && !e.shiftKey) { e.preventDefault(); goBack(); } }}><ArrowLeft aria-hidden className="h-3.5 w-3.5" /> Back{name ? ` to ${name}` : ""}</Link>
    : <button type="button" onClick={goBack} className={look}><ArrowLeft aria-hidden className="h-3.5 w-3.5" /> Back</button>;
}

const STATE_SAYS = { done: "done", now: "now", next: "not yet", stopped: "stopped" } as const;
function Steps({ steps }: { steps: TimelineStep[] }) {
  return (
    <ol className="flex" aria-label="Progress">
      {steps.map(({ key, label, when, state }, i) => (
        <li key={key} aria-current={state === "now" ? "step" : undefined} className="min-w-0 flex-1 last:flex-none last:pr-2">
          <div className="flex items-center gap-2 pr-2">
            <span className={cn("grid h-6 w-6 shrink-0 place-items-center rounded-full text-xs font-semibold", state === "done" ? "bg-success text-success-foreground" : state === "now" ? "bg-primary text-primary-foreground" : state === "stopped" ? "bg-destructive text-destructive-foreground" : "border-2 border-border text-muted-foreground")}>
              {state === "done" ? <Check aria-hidden strokeWidth={3} className="h-3.5 w-3.5" /> : state === "stopped" ? "!" : i + 1}
            </span>
            {i < steps.length - 1 && <span aria-hidden className={cn("h-0.5 flex-1 rounded-full", state === "done" ? "bg-success" : "bg-border")} />}
          </div>
          <p className={cn("mt-1.5 truncate pr-3 text-[13px] font-semibold leading-[18px]", state === "next" && "text-muted-foreground")}>{label}<span className="sr-only">, {STATE_SAYS[state]}</span></p>
          <p className="truncate pr-3 text-xs text-muted-foreground" title={when}>{when}</p>
        </li>
      ))}
    </ol>
  );
}

function VehicleChecks({ job }: { job: DeskJob }) {
  const [open, setOpen] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const before = ["ready_for_pickup", "assigned", "pickup_in_progress"].includes(job.status);
  if (!MOT_ACTIVE_STATUSES.has(job.status)) return null;
  const mot = <JobMotCompliancePanel jobId={job.id} refreshKey={refresh} collapseClear={before && !open} />;
  if (!before) return <div className="empty:hidden [&>section]:rounded-[14px] [&>section]:p-4">{mot}</div>;
  return (
    <Card title="Vehicle check">
      <div className="space-y-3 [&>aside]:border-0 [&>aside]:p-0 [&>section]:border-0 [&>section]:p-0">
        <VehicleComplianceCard compact allowDetails autoCheck jobId={job.id} registration={job.vehicle_reg || ""} earliestDelivery={job.earliest_delivery_date} detailsOpen={open} onDetailsChange={setOpen} onResult={() => setRefresh((n) => n + 1)} />
        {mot}
      </div>
    </Card>
  );
}

function JobPage({ job, onRetry }: { job: DeskJob; onRetry: () => void }) {
  const [params] = useSearchParams();
  const { pathname, search } = useLocation();
  const here = pathname + search;
  const now = useNow();
  const [abort, setAbort] = useState<{ open: boolean; requestedAt?: string | null }>({ open: false });
  const overrides = useEvidenceOverrides(job.id);
  const money = useJobMoney(job);
  const photos = usePhotoUrls(job.id, job.photos);
  const facts = useMemo(() => readJob(job, now), [job, now]);
  const marks = useMemo(() => compareMarks(facts), [facts]);
  const { stage } = facts;
  const delivered = isDelivered(stage);
  const checks = delivered ? closingChecks(facts, marks, overrides.acknowledgedCodes) : [];
  const restrictions = delivered || stage === "stopped" ? [] : deliveryRestrictions(job);
  const ref = job.external_job_number?.trim();
  const editHref = childLink(`/jobs/${job.id}/edit`, params, here).to;
  const podHref = `/jobs/${job.id}/pod?from=${encodeURIComponent(here)}`;

  const records = <><VehicleCard facts={facts} marks={marks} photos={photos} /><HandoverCard facts={facts} /><PhotosCard facts={facts} photos={photos} here={here} /></>;
  const journey = <JourneyCard facts={facts} />;
  const about = <>{/* An aborted job is priced by its own approved fee, in the abort panel. */}{job.status === JOB_STATUS.CANCELLED ? <Card title="Customer charge"><p className="text-xl font-semibold">£0.00</p><p>Cancelled jobs cannot be invoiced.</p></Card> : job.status !== JOB_STATUS.ABORTED && <MoneyCard job={job} stage={stage} money={money} here={here} />}<DetailsCard facts={facts} /></>;
  // Nothing recorded yet, so the main column has room for the price and the details.
  const early = !delivered && stage !== "stopped" && !facts.pickup;

  return (
    <div className="mx-auto max-w-[1360px] space-y-4 px-6 pb-8 pt-[18px]">
      <div className="flex items-center justify-between gap-4"><Back />{ref && <p className="text-[13px] leading-[18px] text-muted-foreground">Job {ref}</p>}</div>
      <header className="flex items-start gap-4">
        <UKPlate reg={job.vehicle_reg} size="standard" className="mt-1" />
        <div className="min-w-0 flex-1">
          <h1 className="max-w-[52ch] text-balance text-[26px] font-semibold leading-[33px] tracking-[-0.022em]"><span className="sr-only">{job.vehicle_reg}. </span>{headline(facts, checks, money.billing)}</h1>
          <div className="mt-1 flex items-center gap-2"><MakeLogo make={job.vehicle_make} /><p className="min-w-0 break-words text-sm text-muted-foreground">{subline(facts)}</p></div>
          {job.status !== JOB_STATUS.CANCELLED && <EvidenceStatusBadges jobId={job.id} className="mt-2" />}
        </div>
        <JobActions job={job} here={here} editHref={editHref} podHref={podHref} backTo={resolveBackTarget(params, HOME)} onAbort={() => setAbort({ open: true })} />
      </header>
      <Steps steps={timeline(facts)} />
      {facts.notLoaded.length > 0 && (
        <p role="alert" className="flex items-center gap-3 rounded-[10px] bg-warning-soft px-4 py-2 text-[13px] leading-[18px]">{unreadText(facts.notLoaded)} <Act onClick={onRetry}>Try again</Act></p>
      )}
      {restrictions.length > 0 && (
        <ul className="space-y-1 rounded-[10px] border border-warning-border bg-warning-soft px-4 py-2.5 text-[13px] font-semibold leading-[18px] text-warning-strong">
          {restrictions.map((r) => <li key={r} className="flex gap-2"><AlertTriangle aria-hidden className="mt-px h-4 w-4 shrink-0" />{r}</li>)}
        </ul>
      )}
      <div className="grid grid-cols-[minmax(0,1fr)_300px] items-start gap-4 min-[1280px]:grid-cols-[minmax(0,1fr)_330px]">
        <div className="min-w-0 space-y-4">
          <AbortPanel job={{ id: job.id, status: job.status, client_id: job.client_id ?? null }} onAbort={(requestedAt) => setAbort({ open: true, requestedAt })} />
          {delivered ? <>{records}{journey}</> : <>{journey}{records}</>}
          {early && <div className="grid grid-cols-2 gap-4">{about}</div>}
          <HistoryCard facts={facts} />
        </div>
        <div className="min-w-0 space-y-4">
          {delivered && <ChecksCard facts={facts} checks={checks} podHref={podHref} onAcknowledge={overrides.acknowledge} onUndo={overrides.unacknowledge} />}
          <NextCard facts={facts} editHref={editHref} />
          {stage === "road" && <Card title="Pickup records"><CheckList checks={pickupChecks(facts)} /></Card>}
          <VehicleChecks key={`${job.id}:${job.vehicle_reg}`} job={job} />
          {!early && about}
        </div>
      </div>
      <AbortJobDialog open={abort.open} onOpenChange={(open) => setAbort((a) => ({ ...a, open }))} job={{ id: job.id, ref: ref || "ref pending", vehicleReg: job.vehicle_reg, status: job.status }} requestedAt={abort.requestedAt} />
    </div>
  );
}

export function DesktopJob() {
  const { jobId = "" } = useParams<{ jobId: string }>();
  const { data: job, isLoading, isError, error, isRefetchError, refetch } = useJob(jobId, { live: true });
  return (
    <DesktopFrame>
      {job ? (
        <>
          {isRefetchError && <p role="alert" className="mx-6 mt-4 flex items-center gap-3 rounded-[10px] bg-warning-soft px-4 py-2 text-[13px] leading-[18px]">This job couldn't be refreshed. It shows the last version that loaded. <Act onClick={() => void refetch()}>Try again</Act></p>}
          <JobPage key={job.id} job={job as DeskJob} onRetry={() => void refetch()} />
        </>
      ) : isLoading ? (
        <div role="status" className="space-y-4 px-6 pb-8 pt-[18px]">
          <span className="sr-only">Loading job</span>
          <Skeleton className="h-[18px] w-28" /><Skeleton className="h-[62px] w-[620px] max-w-full" /><Skeleton className="h-[62px] w-full" />
          <div className="grid grid-cols-[minmax(0,1fr)_300px] gap-4"><Skeleton className="h-[420px] rounded-[14px]" /><Skeleton className="h-[300px] rounded-[14px]" /></div>
        </div>
      ) : (
        <div className="px-6 pt-[18px]">
          <Back />
          <div className="mt-4 rounded-[14px] border bg-card [box-shadow:var(--shadow-card)]">
            {isError && !isJobGone(error) ? <ListLoadError noun="this job" onRetry={() => void refetch()} /> : (
              <div className="px-6 py-14 text-center"><h1 className="text-[17px] font-semibold">Job not found</h1><p className="mt-1 text-[13px] text-muted-foreground">It has been removed, or you don't have access to it.</p></div>
            )}
          </div>
        </div>
      )}
    </DesktopFrame>
  );
}
