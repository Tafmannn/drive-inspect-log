import { SavedInspection } from "@/features/inspection/SavedInspection";
import { isJobGone } from "@/lib/jobLoad";
import { ListLoadError } from "@/components/ListLoadError";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useJobActionChoices } from "@/components/JobActionChoices";
/**
 * Driver Job Detail — Full Execution Screen
 *
 * Expands the Job Card primitive into a complete operational view.
 * Structure:
 *   1. HEADER — status badge · reg · job ref · vehicle info
 *   2. ROUTE  — full pickup & delivery with contacts
 *   3. ALERT  — restrictions / special instructions
 *   4. INSPECTIONS — pickup & delivery status + actions
 *   5. QR HANDOVER — collection & delivery QR codes
 *   6. NOTES — job notes, access notes
 *   7. ACTIONS — primary CTA + secondary (expenses, edit, POD)
 *
 * Does NOT include: financial data, admin rate, activity log for drivers.
 *
 * EXECUTABLE-STATE ENFORCEMENT:
 *   Primary CTA is gated by evaluateExecutableState().
 *   Blocked → no progression. Review-only → view allowed.
 */

import { useLocation, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { withFrom } from "@/lib/navigationUtils";
import { useSafeBack } from "@/hooks/useSafeBack";
import { AppHeader } from "@/components/AppHeader";
import { BottomNav } from "@/components/BottomNav";
import { DashboardSkeleton } from "@/components/DashboardSkeleton";
import { EvidenceStatusBadges } from "@/components/EvidenceStatusBadges";
import { useJob, useDeleteJob, useAdminChangeStatus, useActiveJobs } from "@/hooks/useJobs";
import { useJobExpenses } from "@/hooks/useExpenses";
import { evaluateExecutableState, type ExecutableState } from "@/lib/executionRanking";
import {
  Phone, MapPin, Building, UserRound, ClipboardCheck, Truck,
  FileText, ReceiptPoundSterling, QrCode, Navigation, AlertTriangle, ChevronRight,
  CarFront, Images, Loader2, MoreVertical, ShieldAlert, ChevronDown, CalendarDays, KeyRound, StickyNote,
} from "lucide-react";
import { dayLabel } from "@/lib/collectionDate";
import { Button } from "@/components/ui/button";
import { toast } from "@/hooks/use-toast";
import { lazy, Suspense, useState, useEffect } from "react";
import { createQrConfirmation, getQrConfirmationsForJob, buildQrUrl, type QrConfirmation } from "@/lib/qrApi";
import { QrDisplayModal } from "@/components/QrDisplayModal";
import { useAuth } from "@/context/AuthContext";
import { useIsDesktop } from "@/features/control/hooks/useIsDesktop";
import { dispatchStatus } from "@/features/jobs/selectors";
import { JOB_STATUS } from "@/lib/statusConfig";
import { logClientEvent } from "@/lib/logger";
import { isJobLockedForDriver, lockedJobHeading } from "@/lib/driverJobAccess";
import { DriverJobLocked } from "@/components/DriverJobLocked";
import { useCanViewPod } from "@/hooks/useCanViewPod";

import { PhotoViewer } from "@/components/PhotoViewer";
import { resolveMediaUrlAsync } from "@/lib/mediaResolver";
import { PricingSuggestionPanel } from "@/components/PricingSuggestionPanel";
import { PricingAuditTimeline } from "@/components/PricingAuditTimeline";
import { JobPriceEditor } from "@/components/JobPriceEditor";
import { RoleScope, EvidenceHealthBanner, JobHeaderCard, DriverNote } from "@/components/ui-kit";
import { submittedStages } from "@/features/jobs/lib/addedDamage";
import { AddMissingPhoto } from "@/features/jobs/components/AddMissingPhoto";
import { findMissingPhotos } from "@/features/jobs/lib/missingPhotos";
import { derivePrimaryCta, deliveryRestrictions, MOT_ACTIVE_STATUSES } from "@/features/jobs/lib/jobPage";
import { JobAdminControls } from "@/features/jobs/components/JobAdminControls";
import { VehicleComplianceCard } from "@/features/jobs/components/VehicleComplianceCard";
import { JobMotCompliancePanel } from "@/features/jobs/components/JobMotCompliancePanel";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { evidenceStageLabel, jobWorkspaceEvidenceRequirements } from "@/lib/jobWorkspaceEvidence";
import { canOverrideFrom } from "@/lib/jobStatusOverride";
import { evaluateEvidenceHealth } from "@/lib/evidenceHealth";
import { useEvidenceOverrides } from "@/hooks/useEvidenceOverrides";
import { AbortJobDialog } from "@/features/abort/components/AbortJobDialog";
import { AbortPanel } from "@/features/abort/components/AbortPanel";
import { RequestAbortButton } from "@/features/abort/components/RequestAbortButton";
import { abortErrorMessage, isAbortEligible } from "@/features/abort/lib/abortRules";

// ── Helpers ──────────────────────────────────────────────────────────



function buildFullAddress(parts: (string | null | undefined)[]): string {
  return parts.filter(Boolean).join(", ");
}

// ── Workflow Progress ────────────────────────────────────────────────

type WorkflowStep = "pickup" | "transit" | "delivery";
const STEPS: WorkflowStep[] = ["pickup", "transit", "delivery"];
const STEP_LABELS: Record<WorkflowStep, string> = { pickup: "Pickup", transit: "Transit", delivery: "Delivery" };

function deriveActiveStep(status: string): WorkflowStep | null {
  switch (status) {
    case "ready_for_pickup": case "assigned": case "pickup_in_progress": return "pickup";
    case "pickup_complete": case "in_transit": return "transit";
    case "delivery_in_progress": return "delivery";
    default: return null;
  }
}

function isStepComplete(step: WorkflowStep, status: string): boolean {
  const order: Record<WorkflowStep, number> = { pickup: 0, transit: 1, delivery: 2 };
  const completedUpTo: Record<string, number> = {
    pickup_complete: 0, in_transit: 0, delivery_in_progress: 1,
    delivery_complete: 2, pod_ready: 2, completed: 2,
  };
  const threshold = completedUpTo[status];
  return threshold !== undefined && order[step] <= threshold;
}

// ── Component ────────────────────────────────────────────────────────

// The office layout. Its own download: drivers never open it.
const DesktopJob = lazy(() => import("@/features/control/desktop/job/DesktopJob").then((m) => ({ default: m.DesktopJob })));

/** Admins on a computer get the desktop page. Phones, small tablets and every driver keep the touch page. */
export const JobDetail = () => {
  const { isAdmin, isSuperAdmin } = useAuth();
  const isDesktop = useIsDesktop();
  if (!isDesktop || !(isAdmin || isSuperAdmin)) return <TouchJobDetail />;
  return <Suspense fallback={<div role="status" className="min-h-screen bg-background"><span className="sr-only">Loading job</span></div>}><DesktopJob /></Suspense>;
};

const TouchJobDetail = () => {
  const navigate = useNavigate();
  const { jobId } = useParams<{ jobId: string }>();
  const [searchParams] = useSearchParams();
  const goBack = useSafeBack("/jobs", searchParams);
  const online = useOnlineStatus();
  const { data: job, isLoading, isError, error: jobError, refetch: refetchJob } = useJob(jobId ?? "", { live: true });
  const { data: allActiveJobs } = useActiveJobs();
  const { data: jobExpenses } = useJobExpenses(jobId ?? "");
  const { isAdmin, isSuperAdmin } = useAuth();
  const deleteJob = useDeleteJob();
  const changeStatus = useAdminChangeStatus();
  const canAdmin = isAdmin || isSuperAdmin;
  const [detailsFor, setDetailsFor] = useState<string | null>(null);
  const [motRefresh, setMotRefresh] = useState(0);
  const canViewPod = useCanViewPod();

  const [pricingRevision, setPricingRevision] = useState(0);
  const [tab, setTab] = useState("overview");
  const location = useLocation();
  const [expenseCheck, setExpenseCheck] = useState<string | null>(null);
  useEffect(() => {
    if (!jobId || location.state?.checkExpensesFor !== jobId) return;
    setExpenseCheck(jobId);
    const state = { ...location.state };
    delete state.checkExpensesFor;
    navigate(location.pathname + location.search, { replace: true, state });
  }, [jobId, location, navigate]);
  const [actionsOpen, setActionsOpen] = useState(false);
  useEffect(() => { setTab("overview"); setActionsOpen(false); }, [jobId]);
  const [qrConfirmations, setQrConfirmations] = useState<QrConfirmation[]>([]);
  const [generatingQr, setGeneratingQr] = useState(false);
  const [qrModal, setQrModal] = useState<{ open: boolean; url: string; eventType: string }>({ open: false, url: "", eventType: "" });
  const [resolvedPhotos, setResolvedPhotos] = useState<Record<string, string>>({});
  const [photosLoading, setPhotosLoading] = useState(false);
  const [photoRetryCount, setPhotoRetryCount] = useState(0);
  const [abortDialog, setAbortDialog] = useState<{ open: boolean; requestedAt?: string | null }>({ open: false });

  // Resolve photos for admin gallery — with automatic retry for failures
  useEffect(() => {
    if (!canAdmin || !job?.photos?.length) return;
    let cancelled = false;
    setPhotosLoading(true);

    const resolveWithRetry = async () => {
      const allPhotos = job.photos;
      const failed: typeof allPhotos = [];

      // First pass
      await Promise.all(
        allPhotos.map(async (p) => {
          try {
            const resolved = await resolveMediaUrlAsync(p.url);
            if (!cancelled && resolved) {
              setResolvedPhotos(prev => ({ ...prev, [p.id]: resolved }));
            } else if (!cancelled) {
              failed.push(p);
            }
          } catch {
            if (!cancelled) failed.push(p);
          }
        })
      );

      // Retry pass after 2s for any failures
      if (failed.length > 0 && !cancelled) {
        void logClientEvent("job_detail_photo_retry", "info", {
          jobId, source: "storage", type: "upload",
          context: { failedCount: failed.length },
        });
        await new Promise(r => setTimeout(r, 2000));
        await Promise.all(
          failed.map(async (p) => {
            try {
              const resolved = await resolveMediaUrlAsync(p.url);
              if (!cancelled && resolved) {
                setResolvedPhotos(prev => ({ ...prev, [p.id]: resolved }));
              } else if (!cancelled) {
                void logClientEvent("job_detail_photo_failed", "warn", {
                  jobId, source: "storage", type: "upload",
                  context: { photoId: p.id },
                });
              }
            } catch {
              if (!cancelled) {
                void logClientEvent("job_detail_photo_exception", "warn", {
                  jobId, source: "storage", type: "upload",
                  context: { photoId: p.id },
                });
              }
            }
          })
        );
      }

      if (!cancelled) setPhotosLoading(false);
    };

    void resolveWithRetry();
    return () => { cancelled = true; };
  }, [job?.photos, canAdmin, photoRetryCount]);

  const handleRetryPhotos = () => setPhotoRetryCount(c => c + 1);

  const handleDeleteJob = async () => {
    if (!jobId) return;
    try {
      await deleteJob.mutateAsync(jobId);
      toast({ title: "Job deleted" });
      navigate("/jobs", { replace: true });
    } catch (e) {
      toast({ title: "Delete failed", description: e instanceof Error ? e.message : String(e), variant: "destructive" });
    }
  };

  const handleChangeStatus = async (newStatus: string) => {
    if (!jobId || !newStatus) return;
    try {
      await changeStatus.mutateAsync({ jobId, newStatus });
      toast({ title: `Status changed to ${newStatus.replace(/_/g, " ")}` });
    } catch (e) {
      toast({ title: "Status change failed", description: abortErrorMessage(e), variant: "destructive" });
      throw e;
    }
  };

  useEffect(() => {
    if (!jobId) return;
    getQrConfirmationsForJob(jobId).then(setQrConfirmations).catch(() => {});
  }, [jobId]);

  const handleGenerateQr = async (eventType: "collection" | "delivery") => {
    if (!jobId) return;
    setGeneratingQr(true);
    try {
      const qr = await createQrConfirmation(jobId, eventType);
      setQrConfirmations((prev) => [qr, ...prev]);
      setQrModal({ open: true, url: buildQrUrl(qr.token), eventType });
    } catch {
      toast({ title: "QR generation failed. Please try again.", variant: "destructive" });
    } finally {
      setGeneratingQr(false);
    }
  };

  // Session-scoped admin override for Operational Health blockers.
  // Must be called before any early return to keep hook order stable.
  const evidenceOverrides = useEvidenceOverrides(jobId ?? "");

  // ── Loading ──
  if (isLoading) {
    return (
      <div className="min-h-screen bg-background pb-20">
        <AppHeader title="Job Detail" showBack onBack={goBack} />
        <div className="p-4"><DashboardSkeleton /></div>
        <BottomNav />
      </div>
    );
  }

  // ── Not found / inaccessible ──
  // useJob's query throws (Supabase .single() with 0 matching rows — either
  // a genuinely invalid id or one RLS denies) rather than resolving to null,
  // so `!job` here means "isLoading is done and there is still no job": a
  // real terminal state, not a slow fetch. Previously this fell through to
  // the loading skeleton, which then displayed forever with no indication
  // anything had gone wrong.
  // A failed load or refresh is not that: it offers a retry, and never replaces
  // a job that is already open.
  const gone = !jobId || isJobGone(jobError);
  if (!job && !gone) {
    return (
      <div className="min-h-screen bg-background pb-20">
        <AppHeader title="Job Detail" showBack onBack={goBack} />
        <ListLoadError noun={online ? "this job" : "job"} online={online} onRetry={refetchJob} />
        <BottomNav />
      </div>
    );
  }
  if (!job || gone) {
    return (
      <div className="min-h-screen bg-background pb-20">
        <AppHeader title="Job Detail" showBack onBack={goBack} />
        <div className="p-4 flex flex-col items-center text-center gap-3 py-16">
          <AlertTriangle className="w-10 h-10 text-muted-foreground" />
          <div className="space-y-1">
            <p className="text-sm font-medium text-foreground">Job not found</p>
            <p className="text-[13px] text-muted-foreground max-w-xs">
              This job doesn't exist or you don't have access to it.
            </p>
          </div>
          <Button variant="outline" className="min-h-[44px] rounded-lg mt-2" onClick={goBack}>
            Back to Jobs
          </Button>
        </div>
        <BottomNav />
      </div>
    );
  }

  // Completed (POD approved) jobs are record-only for drivers.
  if (isJobLockedForDriver(job.status, { isAdmin, isSuperAdmin })) {
    return <DriverJobLocked title="Job Detail" heading={lockedJobHeading(job.status)} />;
  }

  const jobRef = job.external_job_number?.trim() || "ref pending";
  const statusStyle = dispatchStatus(job);
  const currentTab = tab === "finance" && !canAdmin ? "overview" : tab;
  const pickupInspection = job.inspections.find((i) => i.type === "pickup");
  const deliveryInspection = job.inspections.find((i) => i.type === "delivery");
  const primaryCta = derivePrimaryCta(job.status, job.has_pickup_inspection, job.has_delivery_inspection);
  const activeStep = deriveActiveStep(job.status);
  // Pass the driver's own active jobs as siblings so the one-job-at-a-time
  // lock works from direct navigation (QR scan, link, history) not just JobList.
  const driverSiblings = (allActiveJobs ?? []).filter(
    (j) => j.driver_id !== null && j.driver_id === job.driver_id
  );
  const execEval = evaluateExecutableState(job, driverSiblings);
  // Admins and super admins can work a job while the driver has another one
  // in progress (e.g. an owner-driver or office correction); they see a
  // warning instead. Drivers stay on one job at a time.
  const adminOverridesActiveLock = canAdmin && execEval.state === "blocked" && !!execEval.activeJobRef;
  const isBlocked = execEval.state === "blocked" && !adminOverridesActiveLock;
  const isReviewOnly = execEval.state === "review_only";
  // Hide any CTA that would open the POD when "View PODs" is off.
  const primaryCtaOpensPod = isReviewOnly || primaryCta.route(job.id).endsWith("/pod");
  const showPrimaryCta = !isBlocked && (canViewPod || !primaryCtaOpensPod);

  const isAborted = job.status === JOB_STATUS.ABORTED;
  const abortEligible = isAbortEligible(job);

  const pickupAddr = buildFullAddress([job.pickup_address_line1, job.pickup_address_line2, job.pickup_city, job.pickup_postcode]);
  const deliveryAddr = buildFullAddress([job.delivery_address_line1, job.delivery_address_line2, job.delivery_city, job.delivery_postcode]);

  // Restrictions / alerts
  const restrictions = deliveryRestrictions(job);

  // Stage-aware evidence health snapshot (presentational; PodReport remains
  // the authoritative gate for closure / PDF generation).
  const requirements = jobWorkspaceEvidenceRequirements(job.status, job.has_pickup_inspection, job.has_delivery_inspection);
  const evidenceHealth = evaluateEvidenceHealth({
        ...requirements,
        currentRunId: (job as { current_run_id?: string | null }).current_run_id ?? null,
        photos: (job.photos) ?? [],
        inspections: (job.inspections) ?? [],
      });


  const compactCompliance = ["ready_for_pickup", "assigned", "pickup_in_progress"].includes(job.status);
  const complianceKey = `${job.id}:${job.vehicle_reg}`;
  const detailsOpen = detailsFor === complianceKey;
  return (
    <div className="min-h-screen bg-background pb-20">
      <div aria-hidden="true" className="pointer-events-none fixed inset-x-0 top-0 z-50 h-[env(safe-area-inset-top,0px)] bg-[#101F3D]" />
      <AppHeader title={`Job ${jobRef}`} showBack onBack={goBack}>
        {!canAdmin && abortEligible && (
          <Button type="button" variant="outline" size="icon" className="h-11 w-11"
            aria-label="Job options" onClick={() => setActionsOpen(true)}><MoreVertical className="h-5 w-5" /></Button>
        )}
        {canAdmin && <Button type="button" variant="outline" size="icon" className="h-11 w-11" aria-label="Job actions" onClick={() => setActionsOpen(true)}><MoreVertical className="h-5 w-5" /></Button>}
      </AppHeader>

      <div className="px-[max(0.75rem,env(safe-area-inset-left))] pr-[max(0.75rem,env(safe-area-inset-right))] py-3 space-y-3 max-w-lg lg:max-w-3xl mx-auto">
        {!!jobError && (
          <p role="status" className="flex items-center justify-between gap-3 rounded-xl bg-warning-soft px-3 py-1.5 text-[13px] leading-snug">
            This job couldn't be refreshed. It shows the last version that loaded.
            <Button type="button" variant="outline" size="sm" className="min-h-11 shrink-0" onClick={() => void refetchJob()}>Try again</Button>
          </p>
        )}
        {/* ── 1. HEADER ── */}
        <JobHeaderCard
          jobRef={jobRef}
          vehicleReg={job.vehicle_reg}
          status={statusStyle}
          make={job.vehicle_make}
          model={job.vehicle_model}
          colour={job.vehicle_colour}
          year={job.vehicle_year}
          vehicleImagePath={job.catalogue_image_path}
          client={job.client_company || job.client_name}
          compact
          clientEmail={job.client_email}
          rightSlot={<EvidenceStatusBadges jobId={job.id} />}
        >
          {dayLabel(job.job_date) && (
            <p className="flex items-center gap-1.5 text-[13px] font-medium text-muted-foreground">
              <CalendarDays className="size-3.5 shrink-0" aria-hidden /> Collection: {dayLabel(job.job_date)}
            </p>
          )}
          {/* Workflow progress */}
          {activeStep && (
            <div className="flex items-center gap-1 mt-2">
              {STEPS.map((step) => {
                const complete = isStepComplete(step, job.status);
                const active = step === activeStep;
                return (
                  <div key={step} className="flex flex-col items-center flex-1">
                    <div
                      className={`h-1.5 w-full rounded-full ${
                        complete ? "bg-success" : active ? "bg-primary" : "bg-muted"
                      }`}
                    />
                    <span
                      className={`text-[11px] mt-0.5 font-medium ${
                        complete ? "text-success" : active ? "text-primary" : "text-muted-foreground"
                      }`}
                    >
                      {STEP_LABELS[step]}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </JobHeaderCard>

        <Tabs value={currentTab} onValueChange={(value) => { if (value !== "finance" || canAdmin) setTab(value); }}>
          <TabsList aria-label="Job workspace" className="w-full h-auto p-1 rounded-xl gap-1">
            {["overview", "evidence", ...(canAdmin ? ["finance"] : [])].map(value => <TabsTrigger key={value} value={value} className="flex-1 min-h-11 px-2 capitalize data-[state=active]:bg-primary data-[state=active]:text-primary-foreground rounded-lg">{value}</TabsTrigger>)}
          </TabsList>
          <TabsContent value="overview" className="space-y-3">
        {compactCompliance && (
          <VehicleComplianceCard compact allowDetails={canAdmin} autoCheck key={complianceKey} detailsOpen={detailsOpen}
            onDetailsChange={open => setDetailsFor(open ? complianceKey : null)} jobId={job.id} onResult={() => setMotRefresh(n => n + 1)} registration={job.vehicle_reg || ""} earliestDelivery={job.earliest_delivery_date} />
        )}
        {canAdmin && MOT_ACTIVE_STATUSES.has(job.status) && (
          <JobMotCompliancePanel key={`mot:${job.id}:${job.vehicle_reg}`} jobId={job.id} refreshKey={motRefresh} collapseClear={compactCompliance && !detailsOpen} />
        )}

        {/* ── 2. ALERT STRIP ── */}
        {restrictions.length > 0 && (
          <div className="p-3 bg-warning/10 border border-warning/20 rounded-xl space-y-1">
            {restrictions.map((r, i) => (
              <div key={i} className="flex items-start gap-2">
                <AlertTriangle className="h-3.5 w-3.5 text-warning shrink-0 mt-0.5" />
                <span className="text-xs text-warning font-medium leading-snug">{r}</span>
              </div>
            ))}
          </div>
        )}

        {/* ── ABORT — request (driver) / review (admin). Aborted jobs have no next step. ── */}
        {canAdmin && (
          <AbortPanel
            job={{ id: job.id, status: job.status, client_id: (job as { client_id?: string | null }).client_id ?? null }}
            onAbort={(requestedAt) => setAbortDialog({ open: true, requestedAt })}
          />
        )}

        {/* ── NEXT STEP — the primary action, surfaced at the top ── */}
        {!isAborted && (
        <div className="space-y-2">
          {(isBlocked || isReviewOnly || !showPrimaryCta) && <div className="flex items-center gap-2 text-xs">
            {isBlocked ? (
              <AlertTriangle className="h-4 w-4 text-muted-foreground shrink-0" />
            ) : (
              <span className={`h-2 w-2 rounded-full shrink-0 ${isReviewOnly ? "bg-muted-foreground" : "bg-primary"}`} />
            )}
            <span className="text-sm font-medium text-foreground">
              {isBlocked
                ? `Blocked — ${execEval.reason}`
                : isReviewOnly
                  ? (execEval.reason || "Awaiting review")
                  : `Next: ${primaryCta.label}`}
            </span>
          </div>}
          {adminOverridesActiveLock && (
            <p data-testid="admin-active-lock-warning" className="text-[13px] text-warning">
              This driver still has Job {execEval.activeJobRef} in progress. You can continue as an admin.
            </p>
          )}
          {showPrimaryCta && (
            <div data-testid="job-primary-action-dock" className="fixed z-40 inset-x-0 bottom-[calc(65px+env(safe-area-inset-bottom,0px))] border-t border-border bg-card/95 p-2 backdrop-blur-sm">
            <div className="max-w-lg lg:max-w-3xl mx-auto pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]">
            <Button
              className="w-full min-h-[48px] rounded-lg text-base"
              variant={isReviewOnly ? "outline" : "default"}
              onClick={() => navigate(
                isReviewOnly
                  ? withFrom(`/jobs/${job.id}/pod`, searchParams)
                  : withFrom(primaryCta.route(job.id), searchParams)
              )}
            >
              {isReviewOnly ? "View POD" : primaryCta.label === "Start Pickup" ? "Start pickup inspection" : primaryCta.label}
              <ChevronRight className="ml-1 h-5 w-5" />
            </Button>
            </div></div>
          )}
          {!canAdmin && abortEligible && <RequestAbortButton key={job.id} jobId={job.id}
            jobRef={jobRef} registration={job.vehicle_reg} open={actionsOpen} onOpenChange={setActionsOpen} />}
        </div>
        )}

        <Section>
          <SectionLabel>Journey</SectionLabel>
          <div className="space-y-3">
        <LegCard
          title="Collect From"
          accent={activeStep === "pickup" ? "primary" : "success"}
          contactName={job.pickup_contact_name}
          company={job.pickup_company}
          address={pickupAddr}
          timeFrom={job.pickup_time_from}
          timeTo={job.pickup_time_to}
          notes={job.pickup_notes}
          accessNotes={job.pickup_access_notes}
          phone={job.pickup_contact_phone}
        />

        {/* ── DELIVER TO ── */}
        <LegCard
          title="Deliver To"
          accent={activeStep === "transit" || activeStep === "delivery" ? "primary" : "success"}
          contactName={job.delivery_contact_name}
          company={job.delivery_company}
          address={deliveryAddr}
          timeFrom={job.delivery_time_from}
          timeTo={job.delivery_time_to}
          notes={job.delivery_notes}
          accessNotes={job.delivery_access_notes}
          phone={job.delivery_contact_phone}
        />

          </div>
        </Section>
        {canAdmin && !isAborted && evidenceHealth.level !== "green" && <Button variant="outline" className="w-full min-h-11 justify-between text-warning border-warning/30" onClick={() => setTab("evidence")}><span className="flex items-center gap-2"><AlertTriangle className="h-4 w-4" /> Evidence needs attention</span><ChevronRight className="h-4 w-4" /></Button>}
        {job.job_notes && <DriverNote label="Job notes" icon={StickyNote} className="shadow-sm">{job.job_notes}</DriverNote>}
        <Button variant="outline" className="w-full min-h-11" onClick={() => navigate(withFrom(`/expenses?jobId=${job.id}`, searchParams))}><ReceiptPoundSterling className="h-4 w-4 mr-2" />Expenses{jobExpenses?.length ? ` (${jobExpenses.length})` : ""}</Button>
        {showPrimaryCta && !isAborted && <div aria-hidden className="h-[65px]" />}
        </TabsContent>
        <TabsContent value="evidence" className="space-y-3">
        {/* ── INSPECTIONS (status only — action lives in Overview) ── */}
        <Section>
          <SectionLabel>Inspections</SectionLabel>
          {isAborted ? (
            <output className="block text-xs text-muted-foreground rounded-lg bg-muted/50 px-3 py-2">
              Not required — collection aborted before handover. Existing inspection records remain preserved.
            </output>
          ) : (
            <>
              <StatusLine label="Pickup Inspection" status={evidenceStageLabel(!!pickupInspection, requirements.requirePickup, job.status === "pickup_in_progress")} />
              <StatusLine label="Pickup photos" status={evidenceStageLabel(evidenceHealth.photoSummary.pickupCount > 0 && (job.photos ?? []).some(p => p.type.startsWith("pickup_") && !!p.url?.trim()), requirements.requirePickup, job.status === "pickup_in_progress")} />
              {pickupInspection?.inspected_at && <SavedInspection key={pickupInspection.id + pickupInspection.updated_at} job={job} inspection={pickupInspection} />}
              <Button size="sm" variant="outline" onClick={() => handleGenerateQr("collection")} disabled={generatingQr} className="min-h-11 rounded-lg w-full"><QrCode className="h-4 w-4 mr-2" /> Collection QR</Button>
              <div className="border-t border-border" />
              <StatusLine label="Delivery Inspection" status={evidenceStageLabel(!!deliveryInspection, requirements.requireDelivery, job.status === "delivery_in_progress")} />
              <StatusLine label="Delivery photos" status={evidenceStageLabel(evidenceHealth.photoSummary.deliveryCount > 0 && (job.photos ?? []).some(p => p.type.startsWith("delivery_") && !!p.url?.trim()), requirements.requireDelivery, job.status === "delivery_in_progress")} />
              {deliveryInspection?.inspected_at && <SavedInspection key={deliveryInspection.id + deliveryInspection.updated_at} job={job} inspection={deliveryInspection} />}
              <Button size="sm" variant="outline" onClick={() => handleGenerateQr("delivery")} disabled={generatingQr} className="min-h-11 rounded-lg w-full"><QrCode className="h-4 w-4 mr-2" /> Delivery QR</Button>
              <p className="text-xs text-muted-foreground">Required at the relevant stage. Pending uploads are not recorded evidence.</p>
            </>
          )}
        </Section>

        {/* ── 6. QR HANDOVER ── */}
        {qrConfirmations.length > 0 && (
        <Section>
          <SectionLabel icon={QrCode}>Handover history</SectionLabel>
          {qrConfirmations.length > 0 && (
            <div className="space-y-1 mt-2">
              {qrConfirmations.map((qr) => (
                <div key={qr.id} className="flex justify-between items-center text-xs py-1">
                  <span className="text-muted-foreground capitalize">{qr.event_type}</span>
                  {qr.confirmed_at ? (
                    <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold bg-success text-success-foreground">
                      ✓ {qr.customer_name} – {new Date(qr.confirmed_at).toLocaleString("en-GB")}
                    </span>
                  ) : (
                    <span className="inline-flex items-center rounded-full px-2 py-0.5 text-[11px] font-semibold border border-border text-muted-foreground">
                      Pending
                    </span>
                  )}
                </div>
              ))}
            </div>
          )}
        </Section>
        )}

        {!isAborted && canViewPod && (job.has_pickup_inspection || job.has_delivery_inspection) && (
          <Button variant="outline" className="w-full min-h-11" onClick={() => navigate(withFrom(`/jobs/${job.id}/pod`, searchParams))}><FileText className="h-4 w-4 mr-2" /> POD Report</Button>
        )}
        <RoleScope admin>
            {isAborted && (
              <output data-testid="abort-evidence-status" className="rounded-xl border border-border bg-muted/30 px-3 py-3 text-xs text-muted-foreground space-y-1">
                <p className="font-semibold text-foreground">Evidence Health — Not applicable (Aborted)</p>
                <p>No pickup or delivery inspection is required for an aborted collection. Existing evidence stays on record; any Abort fee is reviewed separately.</p>
              </output>
            )}
            {!isAborted && (
              <EvidenceHealthBanner
                level={evidenceHealth.level}
                title="Evidence Health"
                blockers={evidenceHealth.blockers.map((b) => ({ code: b.code, message: b.message }))}
                warnings={evidenceHealth.warnings.map((w) => ({ code: w.code, message: w.message }))}
                summary={`${evidenceHealth.photoSummary.pickupCount} pickup · ${evidenceHealth.photoSummary.deliveryCount} delivery`}
                hideWhenGreen
                acknowledgedCodes={evidenceOverrides.acknowledgedCodes}
                onAcknowledge={evidenceOverrides.acknowledge}
                onUnacknowledge={evidenceOverrides.unacknowledge}
              />
            )}
        </RoleScope>
        {/* The existing gallery stays restricted and reachable in Evidence. */}
        <RoleScope admin>
          {/* Admin Photos Section */}
          {job.photos && job.photos.length > 0 && (
            <Section>
              <SectionLabel icon={Images}>Inspection Photos</SectionLabel>
              {photosLoading && (
                <div className="flex items-center gap-2 py-2">
                  <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />
                  <span className="text-xs text-muted-foreground">Loading photos…</span>
                </div>
              )}
              <PhotoViewer
                title="Collection"
                totalExpected={job.photos.filter((p) => p.type.startsWith("pickup_")).length}
                onRetry={handleRetryPhotos}
                photos={job.photos
                  .filter((p) => p.type.startsWith("pickup_"))
                  .map((p) => ({
                    url: resolvedPhotos[p.id] || "",
                    label: p.label || p.type.replace("pickup_", "").replace(/_/g, " "),
                  }))
                  .filter((p) => !!p.url)}
              />
              <PhotoViewer
                title="Delivery"
                totalExpected={job.photos.filter((p) => p.type.startsWith("delivery_")).length}
                onRetry={handleRetryPhotos}
                photos={job.photos
                  .filter((p) => p.type.startsWith("delivery_"))
                  .map((p) => ({
                    url: resolvedPhotos[p.id] || "",
                    label: p.label || p.type.replace("delivery_", "").replace(/_/g, " "),
                  }))
                  .filter((p) => !!p.url)}
              />
              <PhotoViewer
                title="Damage"
                totalExpected={job.photos.filter((p) => p.type === "damage_close_up").length}
                onRetry={handleRetryPhotos}
                photos={job.photos
                  .filter((p) => p.type === "damage_close_up")
                  .map((p) => ({
                    url: resolvedPhotos[p.id] || "",
                    label: p.label || "Damage",
                  }))
                  .filter((p) => !!p.url)}
              />
            </Section>
          )}
          {!isAborted && findMissingPhotos(job).length > 0 && (
            <Section>
              <SectionLabel icon={Images}>Missing photos</SectionLabel>
              <AddMissingPhoto key={job.id} job={job} />
            </Section>
          )}
          {!isAborted && submittedStages(job).map((s, _, all) => (
            <Button key={s.type} variant="outline" className="w-full min-h-11" onClick={() => navigate(withFrom(`/jobs/${job.id}/damage/${s.type}`, searchParams))}>
              <CarFront className="h-4 w-4 mr-2" /> {all.length > 1 ? `Add ${s.label.toLowerCase()} damage` : "Add damage"}
            </Button>
          ))}
          </RoleScope>
        </TabsContent>
        {canAdmin && <TabsContent value="finance" className="space-y-3">
          <RoleScope admin>
            {!isAborted ? <>
              <Section>
                <div className="flex items-center justify-between"><SectionLabel>Saved job price</SectionLabel><span className="text-xs text-muted-foreground">Admin only</span></div>
                <p className="text-2xl font-semibold tabular-nums">{typeof job.total_price === "number" ? `£${job.total_price.toFixed(2)}` : "Not set"}</p>
                <details className="group"><summary className="flex min-h-11 cursor-pointer items-center justify-between rounded-lg border border-border px-3 text-sm font-medium list-none">Edit price <ChevronDown className="h-4 w-4 group-open:rotate-180" /></summary><div className="pt-2">
            <JobPriceEditor
              jobId={job.id}
              initialTotalPrice={(job as { total_price?: number | null }).total_price ?? null}
              initialRatePerMile={(job as { rate_per_mile?: number | null }).rate_per_mile ?? null}
            />
                </div></details>
              </Section>
            <PricingSuggestionPanel compact
              onAccepted={() => { void refetchJob?.(); setPricingRevision(n => n + 1); }}
              jobId={job.id}
              orgId={(job as { org_id?: string }).org_id ?? null}
              clientId={(job as { client_id?: string | null }).client_id ?? null}
              currentTotalPrice={(job as { total_price?: number | null }).total_price ?? null}
              inputs={{
                routeMiles: (job as { route_distance_miles?: number | null }).route_distance_miles
                  ?? (job as { distance_miles?: number | null }).distance_miles
                  ?? null,
                urgency: ((job as { priority?: string }).priority || "").toLowerCase() === "urgent"
                  ? "urgent"
                  : "standard",
                ratePerMileOverride: (job as { rate_per_mile?: number | null }).rate_per_mile ?? null,
              }}
            />
            </> : <Section><SectionLabel>Abort fee</SectionLabel><p className="text-sm text-muted-foreground">An aborted movement is priced through the approved abort workflow.</p><Button variant="outline" onClick={() => setTab("overview")}>Review abort details</Button></Section>}
            <Button variant="outline" className="w-full min-h-11 justify-between" onClick={() => navigate(withFrom(`/expenses?jobId=${job.id}`, searchParams))}>Expenses <ChevronRight className="h-4 w-4" /></Button>
            <details className="group"><summary className="flex min-h-11 cursor-pointer items-center justify-between rounded-xl border border-border bg-card px-3 text-sm font-medium list-none">Pricing history <ChevronDown className="h-4 w-4 group-open:rotate-180" /></summary><div className="pt-2"><PricingAuditTimeline key={`${job.id}:${pricingRevision}`} jobId={job.id} /></div></details>
            <Button variant="outline" className="w-full min-h-11 justify-between" onClick={() => navigate("/control/invoice-prep")}>Invoice preparation <ChevronRight className="h-4 w-4" /></Button>
          </RoleScope>
        </TabsContent>}
        </Tabs>
      </div>

      {!canAdmin && expenseCheck === job.id && (
        <Dialog open onOpenChange={open => { if (!open) setExpenseCheck(null); }}>
          <DialogContent className="max-w-sm rounded-2xl">
            <DialogHeader>
              <DialogTitle>All expenses logged?</DialogTitle>
            </DialogHeader>
            <DialogDescription>
              Delivery submitted · {job.vehicle_reg}
              {jobExpenses && ` · ${jobExpenses.length} logged`}
            </DialogDescription>
            <Button className="min-h-11" onClick={() => setExpenseCheck(null)}>
              {jobExpenses?.length === 0 ? "No expenses incurred" : "All expenses logged"}
            </Button>
            <Button className="min-h-11" variant="outline" onClick={() => {
              setExpenseCheck(null);
              navigate(withFrom(`/expenses?jobId=${job.id}`, searchParams));
            }}>Add missing expenses</Button>
          </DialogContent>
        </Dialog>
      )}
      {canAdmin && <Dialog open={actionsOpen} onOpenChange={setActionsOpen}>
        <DialogContent className="max-w-sm max-h-[85dvh] overflow-y-auto">
          <DialogHeader><DialogTitle>Job actions</DialogTitle></DialogHeader>
          <JobAdminControls jobId={job.id} jobStatus={job.status} onChangeStatus={handleChangeStatus} onDelete={handleDeleteJob} onAbort={abortEligible ? () => { setActionsOpen(false); setAbortDialog({ open: true }); } : undefined} />
          <details className="group"><summary className="flex items-center justify-between min-h-11 cursor-pointer list-none border border-border rounded-lg px-3 text-sm">Activity history <ChevronDown className="h-4 w-4 group-open:rotate-180" /></summary>
            <ul className="space-y-2 pt-2 text-xs text-muted-foreground">{(job.activity_log ?? []).length ? [...job.activity_log].reverse().map(event => <li key={event.id} className="rounded-lg border border-border p-2 break-words"><p className="font-medium text-foreground">{event.action.replace(/_/g, " ")}</p><p>{new Date(event.created_at).toLocaleString("en-GB")}</p>{event.from_status && event.to_status && <p>{event.from_status.replace(/_/g, " ")} → {event.to_status.replace(/_/g, " ")}</p>}{event.notes && <p className="whitespace-pre-wrap">{event.notes}</p>}</li>) : <li>No activity records available.</li>}</ul>
          </details>
          {isSuperAdmin && canOverrideFrom(job.status) && <Button variant="outline" className="w-full min-h-11" onClick={() => navigate(`/super-admin/jobs/${job.id}/corrections`)}><ShieldAlert className="h-4 w-4 mr-2" /> Advanced administration</Button>}
        </DialogContent>
      </Dialog>}


      {canAdmin && (
        <AbortJobDialog
          open={abortDialog.open}
          onOpenChange={(open) => setAbortDialog((d) => ({ ...d, open }))}
          job={{ id: job.id, ref: jobRef, vehicleReg: job.vehicle_reg, status: job.status }}
          requestedAt={abortDialog.requestedAt}
        />
      )}

      <QrDisplayModal
        isOpen={qrModal.open}
        onClose={() => setQrModal((prev) => ({ ...prev, open: false }))}
        url={qrModal.url}
        eventType={qrModal.eventType}
        jobRef={jobRef}
      />
      <BottomNav />
    </div>
  );
};

// ── Sub-components ───────────────────────────────────────────────────

function Section({ children }: { children: React.ReactNode }) {
  return (
    <div className="p-4 rounded-xl bg-card border border-border shadow-sm space-y-2">
      {children}
    </div>
  );
}

function SectionLabel({ children, icon: Icon }: { children: React.ReactNode; icon?: React.ComponentType<{ className?: string }> }) {
  return (
    <h3 className="text-sm font-semibold text-muted-foreground flex items-center gap-1.5 mb-1">
      {Icon && <Icon className="w-4 h-4" />}
      {children}
    </h3>
  );
}

function ContactRow({
  icon: Icon,
  text,
  href,
  external,
}: {
  icon: React.ComponentType<{ className?: string }>;
  text: string;
  href?: string;
  external?: boolean;
}) {
  const content = href ? (
    <a
      href={href}
      {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
      className="text-sm text-primary hover:underline underline-offset-2"
    >
      {text}
    </a>
  ) : (
    <span className="text-sm text-foreground">{text}</span>
  );

  return (
    <div className="flex items-start gap-2 min-h-[36px]">
      <Icon className="w-4 h-4 text-muted-foreground mt-0.5 shrink-0" />
      {content}
    </div>
  );
}

/**
 * A route leg (Collect From / Deliver To) as a card with a coloured left
 * accent so pickup and delivery read apart at a glance, plain-text address,
 * and one clear Call + Navigate action pair (replacing the old tiny tel:/maps
 * text links and the duplicate full-width navigate button).
 */
function LegCard({
  title, accent, contactName, company, address, timeFrom, timeTo, notes, accessNotes, phone,
}: {
  title: string;
  accent: "primary" | "success";
  contactName: string;
  company?: string | null;
  address: string;
  timeFrom?: string | null;
  timeTo?: string | null;
  notes?: string | null;
  accessNotes?: string | null;
  phone?: string | null;
}) {
  const choices = useJobActionChoices();
  const borderClass = accent === "primary" ? "border-l-primary" : "border-l-muted-foreground/40";
  const dotClass = accent === "primary" ? "bg-primary" : "bg-muted-foreground";
  return (
    <div className={`pl-3 border-l-2 ${borderClass} space-y-1.5`}>
      <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-[0.08em] text-foreground/80">
        <span className={`h-2 w-2 rounded-full ${dotClass}`} aria-hidden /> {title}
      </h3>
      {/* Who, then where: the company sits directly under the contact's name. */}
      <div className="flex items-start gap-2">
        <UserRound className="w-4 h-4 text-muted-foreground mt-0.5 shrink-0" aria-hidden />
        <div className="min-w-0">
          <p className="text-sm font-medium text-foreground break-words">{contactName}</p>
          {company && (
            <p className="flex items-center gap-1 text-xs text-muted-foreground break-words">
              <Building className="h-3 w-3 shrink-0" aria-hidden /> {company}
            </p>
          )}
        </div>
      </div>
      <div className="flex items-start gap-2">
        <MapPin className="w-4 h-4 text-muted-foreground mt-0.5 shrink-0" />
        <span className="text-sm text-foreground">{address}</span>
      </div>
      {timeFrom && (
        <p className="text-xs text-foreground/70 pl-6">
          Time: {timeFrom}{timeTo ? ` – ${timeTo}` : ""}
        </p>
      )}
      {(notes || accessNotes) && (
        <div className="space-y-2 pt-1">
          {notes && <DriverNote label={title === "Collect From" ? "Collection notes" : "Delivery notes"}>{notes}</DriverNote>}
          {accessNotes && <DriverNote label="Access" icon={KeyRound}>{accessNotes}</DriverNote>}
        </div>
      )}
      <div className="flex gap-2 mt-2">
        <Button
          variant="outline"
          size="sm"
          className="flex-1 min-h-[44px] rounded-lg"
          disabled={!phone}
          onClick={() => choices.contact(phone, title === "Collect From" ? "Collection contact" : "Delivery contact")}
        >
          <Phone className="h-4 w-4 mr-1.5" /> Contact
        </Button>
        <Button
          variant="outline"
          size="sm"
          className="flex-1 min-h-[44px] rounded-lg"
          onClick={() => choices.navigate(address)}
        >
          <Navigation className="h-4 w-4 mr-1.5" /> Navigate
        </Button>
      </div>
      {choices.dialog}
    </div>
  );
}

/** A read-only inspection status row (the action now lives in the Next-step card). */
function StatusLine({ label, status }: { label: string; status: ReturnType<typeof evidenceStageLabel> }) {
  return (
    <div className="flex items-center justify-between min-h-[36px]">
      <span className="text-sm text-foreground">{label}</span>
      <span
        className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase leading-none ${
          status === "Recorded" ? "bg-success/15 text-success" : status === "Missing" ? "bg-destructive/10 text-destructive" : "border border-border text-muted-foreground"
        }`}
      >
        {status}
      </span>
    </div>
  );
}

function InspectionRow({
  label,
  done,
  onAction,
  actionIcon: ActionIcon,
  warning,
  blocked = false,
}: {
  label: string;
  done: boolean;
  onAction?: () => void;
  actionIcon: React.ComponentType<{ className?: string }>;
  warning?: string;
  /**
   * Hard block (e.g. driver has another job in progress, or the job's own
   * status disallows action) — never overridable via double-tap. Distinct
   * from a soft `warning` (e.g. "Awaiting review"), which the driver can
   * still tap through twice to proceed anyway.
   */
  blocked?: boolean;
}) {
  const [dismissed, setDismissed] = useState(false);

  // Reset dismissed whenever the warning message changes so a new warning
  // always requires a fresh double-tap confirmation.
  useEffect(() => {
    setDismissed(false);
  }, [warning]);

  const handleAction = () => {
    if (warning && !dismissed) {
      setDismissed(true);
      toast({ title: `⚠️ ${warning}`, description: "Tap again to proceed anyway." });
      return;
    }
    onAction?.();
  };

  return (
    <div className="flex items-center justify-between min-h-[44px]">
      <div className="flex flex-col">
        <span className="text-sm text-foreground">{label}</span>
        {warning && !dismissed && (
          <span className="text-[10px] text-warning font-medium flex items-center gap-0.5">
            <AlertTriangle className="h-2.5 w-2.5" /> {warning}
          </span>
        )}
      </div>
      {done ? (
        <span className="inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-semibold uppercase leading-none bg-success text-success-foreground">
          Complete
        </span>
      ) : onAction ? (
        <Button
          size="sm"
          onClick={handleAction}
          disabled={blocked}
          variant={warning && !dismissed ? "outline" : "default"}
          className="min-h-[44px] rounded-lg"
        >
          <ActionIcon className="w-4 h-4 mr-1" /> {blocked ? "Blocked" : warning && !dismissed ? "Override" : "Start"}
        </Button>
      ) : null}
    </div>
  );
}
