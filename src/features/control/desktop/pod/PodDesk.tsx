/** One job's proof of delivery on a wide screen, for admins: the document, with its checks, closing and sending beside it. */
import { useMemo } from "react";
import { useSearchParams } from "react-router-dom";
import { ArrowLeft, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAuth } from "@/context/AuthContext";
import { ConfirmAction, ConfirmActionWithInput } from "@/features/users/components/ConfirmAction";
import { resolveBackTarget } from "@/lib/navigationUtils";
import { PodReport, type PodDeskProps } from "@/pages/PodReport";
import { quiet, small, Suggestion } from "../JobAdvice";
import { CheckList } from "../job/ChecksCard";
import { isDelivered, readJob, type DeskJob, type JobFacts } from "../job/jobFacts";
import { compareMarks } from "../job/marks";
import { Go } from "../job/parts";
import { closingChecks, pickupChecks, unreadText, type Check } from "../job/story";
import { plural } from "../planTime";
import { useNow } from "../useDayPlan";
import { Failed, Loading, Page, PanelLoading, PanelSection } from "../platform/parts";
import { JobHeading } from "../records/JobHeading";

type Ready = NonNullable<PodDeskProps["ready"]>;

function podTitle(reg: string, needsClosing: boolean, status: string, failing: number, unread: boolean): string {
  if (unread) return `Part of ${reg}'s record didn't load`;
  if (!needsClosing) return status === "completed" ? `${reg} is delivered and closed` : `${reg}'s proof of delivery isn't finished yet`;
  return failing ? `${reg} has ${plural(failing, "gap")} to deal with before closing` : `${reg} is ready to close`;
}

/** Closing always asks first. With gaps it also asks why, and Driver Pay is given that reason. */
function CloseJob({ ready, accepted, unread }: Readonly<{ ready: Ready; accepted: number; unread: boolean }>) {
  const { job, closing, reason } = ready;
  const button = <Button type="button" size="sm" className={small} disabled={closing || unread || !ready.canClose}>{closing && <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />}Close job</Button>;
  if (!ready.canClose || unread) return button;
  const ask = { title: `Close ${job.vehicle_reg}?`, confirm: "Close job", onConfirm: ready.onClose, trigger: button };
  const then = "The job then counts as finished and can be invoiced.";
  const gaps = accepted ? `You acknowledged ${plural(accepted, "gap")}, and closing the job won't fill ${accepted === 1 ? "it" : "them"}. ${then}` : then;
  if (!reason) return <ConfirmAction {...ask} description={gaps} />;
  return <ConfirmActionWithInput {...ask} description={`${gaps} If signatures are missing, driver pay accepts your reason in place of them.`}
    inputLabel="Why is it being closed with gaps?" inputValue={reason.value} onInputChange={reason.set} inputOk={reason.ok} />;
}

function Closing({ ready, facts, checks }: { ready: Ready; facts: JobFacts; checks: Check[] }) {
  const { overrides } = ready;
  const unread = facts.notLoaded.length > 0;
  const failing = checks.filter((c) => c.state === "fail").length;
  const accepted = checks.filter((c) => c.state === "accepted").length;
  return (
    <PanelSection title={isDelivered(facts.stage) ? "Checks" : "Records so far"}>
      {!checks.length && <p className="text-[13px] text-muted-foreground">Nothing has been recorded yet.</p>}
      <CheckList checks={checks} onAcknowledge={ready.needsClosing ? overrides.acknowledge : undefined} onUndo={ready.needsClosing ? overrides.unacknowledge : undefined} />
      {ready.needsClosing && (
        <Suggestion
          title={unread ? "Don't decide yet" : failing ? "Fix the gaps, or acknowledge them" : "Read it through, then close the job"}
          reason={unread ? "Some records didn't load, so these checks aren't complete." : failing ? "What you acknowledge stays on the record as missing." : "It then counts as finished and can be invoiced."}
        >
          <CloseJob ready={ready} accepted={accepted} unread={unread} />
        </Suggestion>
      )}
    </PanelSection>
  );
}

function ReadyPod({ ready, retry }: { ready: Ready; retry: () => unknown }) {
  const [params] = useSearchParams();
  const now = useNow();
  const job = ready.job as DeskJob;
  const facts = useMemo(() => readJob(job, now), [job, now]);
  const marks = useMemo(() => compareMarks(facts), [facts]);
  const checks = isDelivered(facts.stage) ? closingChecks(facts, marks, ready.overrides.acknowledgedCodes) : facts.pickup ? pickupChecks(facts) : [];
  const unread = facts.notLoaded.length > 0;
  const back = resolveBackTarget(params, `/jobs/${job.id}`);
  const here = `/jobs/${job.id}/pod?from=${encodeURIComponent(back)}`;
  const busy = ready.preparing || ready.sending;
  return (
    <Page
      title={podTitle(job.vehicle_reg, ready.needsClosing, job.status, checks.filter((c) => c.state === "fail").length, unread)}
      detail="This is what the client receives. The checks beside it are only for you."
      missing={unread ? [{ text: unreadText(facts.notLoaded), retry }] : []}
      tools={<Go to={back}><ArrowLeft aria-hidden className="h-3.5 w-3.5" />Back</Go>}
      panelLabel="Checks and sending"
      panel={<>
        <PanelSection><JobHeading from={here} job={{ id: job.id, reg: job.vehicle_reg, make: job.vehicle_make, vehicle: [job.vehicle_make, job.vehicle_model].filter(Boolean).join(" "), number: job.external_job_number, client: job.client_company || job.client_name }} /></PanelSection>
        <Closing ready={ready} facts={facts} checks={checks} />
        <PanelSection title="Send or keep">
          <div className="flex flex-wrap gap-2">
            <Button type="button" size="sm" variant="outline" className={quiet} disabled={busy} onClick={ready.onEmail}>Email POD</Button>
            <Button type="button" size="sm" variant="outline" className={quiet} disabled={busy} onClick={ready.onDownload}>{ready.preparing && <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />}{ready.preparing ? "Preparing the PDF" : "Download PDF"}</Button>
            {ready.onEmailCollection && <Button type="button" size="sm" variant="outline" className={quiet} disabled={busy} onClick={ready.onEmailCollection}>Email proof of collection</Button>}
          </div>
          <p className="text-xs leading-4 text-muted-foreground">You choose who it goes to before anything is sent.</p>
        </PanelSection>
      </>}
    >
      <div className="pod-paper mx-auto max-w-[860px]">{ready.paper}</div>
      {ready.dialogs}
    </Page>
  );
}

function Layout({ state, jobId, retry, ready }: PodDeskProps) {
  if (ready) return <ReadyPod ready={ready} retry={retry} />;
  if (state === "loading") return <Page title="Proof of delivery" panelLabel="Checks and sending" panel={<PanelLoading />}><Loading rows={8} /></Page>;
  if (state === "failed") return <Page title="Proof of delivery"><Failed noun="this proof of delivery" retry={retry} /></Page>;
  if (state === "cancelled") return <Page title="Job cancelled" detail="A cancelled job has no proof of delivery."><Go to={`/jobs/${jobId}`} main>Open job</Go></Page>;
  if (state === "aborted") return <Page title="There is no proof of delivery" detail="The collection was aborted, so nothing was delivered. What happened is on the job."><Go to={`/jobs/${jobId}`} main>Open job</Go></Page>;
  return <Page title="Job not found" detail="It has been removed, or you don't have access to it."><Go to="/control/jobs">All jobs</Go></Page>;
}

/** Drivers can open a POD on a computer too, and they keep the page they know. */
export function PodDesk() {
  const { isAdmin, isSuperAdmin } = useAuth();
  return isAdmin || isSuperAdmin ? <PodReport Desk={Layout} /> : <PodReport />;
}
