import { savedDamageDescription, savedDamageLabel } from "@/features/damage/damageModel";
import { useState, useEffect, type ComponentType, type ReactNode } from "react";
import { resolveMediaUrlAsync } from "@/lib/mediaResolver";
import { resolveSignatureUrlSimple } from "@/lib/resolveSignatureUrlSimple";
import { AppHeader } from "@/components/AppHeader";
import { DetailSkeleton } from "@/components/skeletons";
import { Card } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { PhotoViewer } from "@/components/PhotoViewer";
import { PodEmailConfirmDialog } from "@/components/PodEmailConfirmDialog";
import { PodFileDialog } from "@/components/PodFileDialog";
import { useJob, useUpdateJob } from "@/hooks/useJobs";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { isJobGone } from "@/lib/jobLoad";
import { ListLoadError } from "@/components/ListLoadError";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { useSafeBack } from "@/hooks/useSafeBack";
import { useQueryClient } from "@tanstack/react-query";
import { invalidateForEvent } from "@/lib/mutationEvents";
import {
  Loader2,
  Mail,
  Share2,
  FileDown,
  ImageOff,
  PenLine,
  Images,
  ReceiptPoundSterling as Receipt,
  CheckCircle,
  MoreVertical,
} from "lucide-react";
import { completeJobRpc, completeJobWithOverride } from "@/lib/api";
import { MIN_REASON_LENGTH } from "@/lib/jobStatusOverride";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { preparePodPdfFile, emailPodPdf, emailPocPdf } from "@/lib/podPdf";
import { FUEL_PERCENT_TO_LABEL } from "@/lib/types";
import { evaluatePodReadiness } from "@/lib/podReadiness";
import { EvidenceHealthBanner, RoleScope } from "@/components/ui-kit";
import { toast } from "@/hooks/use-toast";
import { getStatusStyle } from "@/lib/statusConfig";
import { UKPlate } from "@/components/UKPlate";
import { getChecklistItems } from "@/lib/inspectionFields";
import { useAuth } from "@/context/AuthContext";
import { isJobLockedForDriver, lockedJobHeading } from "@/lib/driverJobAccess";
import { DriverJobLocked } from "@/components/DriverJobLocked";
import { useCanViewPod } from "@/hooks/useCanViewPod";
import type { Photo } from "@/lib/types";
import { canonicalisePhotos } from "@/lib/photoDedupe";
import { evaluateEvidenceHealth } from "@/lib/evidenceHealth";
import { useEvidenceOverrides } from "@/hooks/useEvidenceOverrides";

const fuelLabel = (pct: number | null | undefined): string => {
  if (pct == null) return "N/A";
  return FUEL_PERCENT_TO_LABEL[pct] ?? `${pct}%`;
};

const safeDate = (iso: string | null | undefined): string => {
  if (!iso) return "—";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleString("en-GB", {
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
};

const yesNo = (val: string | null | undefined): string => {
  if (!val) return "—";
  return val;
};

const SignatureCard = ({
  label,
  name,
  url,
  slot,
}: {
  label: string;
  name: string | null | undefined;
  url: string | null;
  slot?: string;
}) => {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [url]);

  return (
    <div className="space-y-1">
      <div className="text-[10px] text-muted-foreground font-medium uppercase tracking-wider">
        {label}
      </div>
      <div className="text-xs text-foreground font-medium">{name || "—"}</div>
      {url && !failed ? (
        <img
          src={url}
          alt={`${label} signature`}
          className="w-full h-20 object-contain rounded border border-border bg-slate-100"
          onLoad={() => console.info("[SIG IMG LOADED]", { slot, url: url.slice(0, 120) })}
          onError={() => {
            console.error("[SIG IMG FAILED]", { slot, url: url.slice(0, 120) });
            setFailed(true);
          }}
        />
      ) : (
        <div className="h-16 border border-dashed rounded-md bg-muted/50 flex flex-col items-center justify-center gap-0.5">
          {url ? (
            <>
              <ImageOff className="h-4 w-4 text-muted-foreground/50" />
              <span className="text-[10px] text-muted-foreground">
                Couldn't load
              </span>
            </>
          ) : (
            <>
              <PenLine className="h-4 w-4 text-muted-foreground/50" />
              <span className="text-[10px] text-muted-foreground">
                Not signed
              </span>
            </>
          )}
        </div>
      )}
    </div>
  );
};

/** What the wide-screen layout arranges for an admin. The document, its photos and sending all stay here. */
export interface PodDeskProps {
  state: "loading" | "failed" | "gone" | "cancelled" | "aborted" | "ready";
  jobId: string;
  retry: () => unknown;
  ready?: {
    job: NonNullable<ReturnType<typeof useJob>["data"]>;
    paper: ReactNode;
    dialogs: ReactNode;
    /** Every gap has been acknowledged, or there are none. */
    canClose: boolean;
    needsClosing: boolean;
    closing: boolean;
    onClose: () => void;
    /** Set when closing needs a reason, because evidence is missing and was acknowledged. */
    reason: { value: string; set: (reason: string) => void; ok: boolean } | null;
    preparing: boolean;
    sending: boolean;
    onEmail: () => void;
    onEmailCollection: (() => void) | null;
    onDownload: () => void;
    overrides: ReturnType<typeof useEvidenceOverrides>;
  };
}

export const PodReport = ({ Desk }: Readonly<{ Desk?: ComponentType<PodDeskProps> }> = {}) => {
  const navigate = useNavigate();
  const { jobId } = useParams<{ jobId: string }>();
  const [searchParams] = useSearchParams();
  const goBack = useSafeBack(jobId ? `/jobs/${jobId}` : "/jobs", searchParams);
  const { data: job, isLoading, error: jobError, refetch: refetchJob } = useJob(jobId ?? "");
  const online = useOnlineStatus();
  const { isAdmin, isSuperAdmin } = useAuth();
  const canViewPod = useCanViewPod();
  const updateJob = useUpdateJob();
  const qc = useQueryClient();

  // Hook MUST be declared before any early return to keep hook order
  // stable across loading → loaded transitions (React invariant).
  const evidenceOverrides = useEvidenceOverrides(jobId ?? "");

  const [pdfLoading, setPdfLoading] = useState(false);
  const [readyPdf, setReadyPdf] = useState<{ jobId: string; file: File; action: "share" | "download" } | null>(null);
  const [downloadingPhotos, setDownloadingPhotos] = useState(false);
  const [confirmingReview, setConfirmingReview] = useState(false);
  const [emailConfirmOpen, setEmailConfirmOpen] = useState(false);
  // Which document the recipient dialog is for: the POD, or a Proof of
  // Collection (sent by hand once the vehicle has been collected).
  const [emailKind, setEmailKind] = useState<"delivery" | "collection">("delivery");
  const [sendingEmail, setSendingEmail] = useState(false);
  const [emailFailure, setEmailFailure] = useState<{ jobId: string; message: string; file: File } | null>(null);

  // Note: actual gating uses podReadiness below — this only enables the
  // button shell for admins on the right job statuses. Approval still
  // requires `safeToApprove` to be true.
  const canConfirmReview = (isAdmin || isSuperAdmin) && job &&
    ["pod_ready", "delivery_complete"].includes(job.status);

  const [closeReason, setCloseReason] = useState("");
  const reasonOk = closeReason.trim().length >= MIN_REASON_LENGTH;

  const handleConfirmReview = async (withOverride: boolean) => {
    if (!job || confirmingReview || (withOverride && !reasonOk)) return;
    setConfirmingReview(true);
    try {
      // Centralized validated completion path — writes activity log
      // and enforces transition. Direct status updates are forbidden.
      const paid = withOverride
        ? (await completeJobWithOverride(job.id, closeReason)).deliveryConfirmed
        : (await completeJobRpc(job.id, "Confirmed via POD report"), false);
      setCloseReason("");
      invalidateForEvent(qc, "pod_approved", [["job", job.id]]);
      toast({ title: "Review confirmed — job completed", description: paid ? "Your reason stands in for the missing signatures. The driver's pay can now be approved." : undefined, variant: "success" });
    } catch (e) {
      toast({ title: "Failed to confirm", description: e instanceof Error ? e.message : "Please try again.", variant: "destructive" });
    } finally {
      setConfirmingReview(false);
    }
  };
  const [resolvedSignatures, setResolvedSignatures] = useState<
    Record<string, string | null>
  >({});
  const [resolvedPhotos, setResolvedPhotos] = useState<Record<string, string>>(
    {}
  );
  const [photoRetryCount, setPhotoRetryCount] = useState(0);

  useEffect(() => {
    let cancelled = false;
    const effectId = Date.now();

    async function resolveAllMedia() {
      if (!job) return;

      const pickup = job.inspections.find((i) => i.type === "pickup");
      const delivery = job.inspections.find((i) => i.type === "delivery");

      const nextSignatures: Record<string, string | null> = {};

      const sigSlots: Record<string, string | null> = {
        pickup_driver: pickup?.driver_signature_url ?? null,
        pickup_customer: pickup?.customer_signature_url ?? null,
        delivery_driver: delivery?.driver_signature_url ?? null,
        delivery_customer: delivery?.customer_signature_url ?? null,
      };

      console.info("[SIG SLOTS]", sigSlots);

      // Resolve each signature slot independently via simple helper
      await Promise.all(
        Object.entries(sigSlots).map(async ([slot, raw]) => {
          if (!raw) {
            nextSignatures[slot] = null;
            return;
          }

          try {
            const resolved = await resolveSignatureUrlSimple(raw);
            if (cancelled) return;

            if (!resolved || !resolved.startsWith("https://")) {
              console.error("[SIG FAIL]", { slot, raw: raw.slice(0, 80), resolved });
              nextSignatures[slot] = null;
              return;
            }
            nextSignatures[slot] = resolved;
          } catch (err) {
            nextSignatures[slot] = null;
            console.error("[SIG EXCEPTION]", {
              slot,
              error: err instanceof Error ? err.message : String(err),
            });
          }
        })
      );

      if (cancelled) {
        console.info("[POD-Sig] effect cancelled, discarding", { effectId });
        return;
      }

      // Commit signatures immediately — don't wait for photos
      if (!cancelled) {
        console.info("[POD-Sig] committing signatures", {
          effectId,
          slots: Object.fromEntries(
            Object.entries(nextSignatures).map(([k, v]) => [k, v ? "https://..." : null])
          ),
        });
        setResolvedSignatures(nextSignatures);
      }

      // Resolve photos with retry for failures
      const allPhotos = job.photos ?? [];
      const nextPhotos: Record<string, string> = {};
      const failedPhotos: typeof allPhotos = [];

      const photoResults = await Promise.allSettled(
        allPhotos.map(async (photo) => {
          const resolved = await resolveMediaUrlAsync(photo.url);
          return { id: photo.id, resolved, photo };
        })
      );

      for (const result of photoResults) {
        if (result.status === "fulfilled" && result.value.resolved && !cancelled) {
          nextPhotos[result.value.id] = result.value.resolved;
        } else if (result.status === "fulfilled" && !result.value.resolved) {
          failedPhotos.push(result.value.photo);
        } else if (result.status === "rejected") {
          const photo = allPhotos.find((_, i) => photoResults[i] === result);
          if (photo) failedPhotos.push(photo);
        }
      }

      // Retry pass for failed photos after 2s
      if (failedPhotos.length > 0 && !cancelled) {
        console.info('[PodReport] Retrying ' + failedPhotos.length + ' failed photos');
        await new Promise(r => setTimeout(r, 2000));
        const retryResults = await Promise.allSettled(
          failedPhotos.map(async (photo) => {
            const resolved = await resolveMediaUrlAsync(photo.url);
            return { id: photo.id, resolved };
          })
        );
        for (const result of retryResults) {
          if (result.status === "fulfilled" && result.value.resolved && !cancelled) {
            nextPhotos[result.value.id] = result.value.resolved;
          } else {
            const failedId = result.status === "fulfilled" ? result.value.id : "unknown";
            console.warn('[PodReport] Photo failed after retry', { id: failedId });
          }
        }
      }

      if (!cancelled) {
        setResolvedPhotos(nextPhotos);
      }
    }

    void resolveAllMedia();

    return () => {
      cancelled = true;
    };
  }, [job, photoRetryCount]);

  const handleRetryPhotos = () => setPhotoRetryCount(c => c + 1);

  const handleDownloadPhotos = async (photos: Photo[], label: string) => {
    if (!photos.length) {
      toast({ title: `No ${label} photos to download` });
      return;
    }

    setDownloadingPhotos(true);
    try {
      let downloaded = 0;

      for (const photo of photos) {
        const url =
          resolvedPhotos[photo.id] || (await resolveMediaUrlAsync(photo.url));
        if (!url) continue;

        try {
          const res = await fetch(url);
          if (!res.ok) continue;

          const blob = await res.blob();
          const objUrl = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = objUrl;
          const ext = blob.type.includes("png") ? "png" : "jpg";
          a.download = `${label}_${photo.label || photo.type}_${downloaded + 1}.${ext}`;
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(objUrl);
          downloaded++;
          await new Promise((r) => setTimeout(r, 300));
        } catch {
          // skip individual failures
        }
      }

      toast({ title: `Downloaded ${downloaded}/${photos.length} ${label} photos` });
    } finally {
      setDownloadingPhotos(false);
    }
  };

  const handlePreparePdf = async (action: "share" | "download") => {
    if (!job || pdfLoading) return;
    setPdfLoading(true);
    try {
      const file = await preparePodPdfFile(job);
      setReadyPdf({ jobId: job.id, file, action });
    } catch {
      toast({ title: "Could not prepare the PDF", description: "Please try again.", variant: "destructive" });
    } finally {
      setPdfLoading(false);
    }
  };

  // "Email" button only opens the confirm dialog — the actual send happens
  // in handleConfirmedEmailPdf once the recipient is confirmed/amended.
  const handleEmailPdf = () => {
    if (!job) return;
    setEmailFailure(null);
    setEmailKind("delivery");
    setEmailConfirmOpen(true);
  };

  const handleEmailPoc = () => {
    if (!job) return;
    setEmailFailure(null);
    setEmailKind("collection");
    setEmailConfirmOpen(true);
  };

  const handleConfirmedEmailPdf = async (confirmedEmail: string) => {
    if (!job) return;

    setEmailFailure(null);
    setSendingEmail(true);
    const docLabel = emailKind === "collection" ? "Proof of Collection" : "POD";
    try {
      const result =
        emailKind === "collection"
          ? await emailPocPdf(job, confirmedEmail)
          : await emailPodPdf(job, confirmedEmail);

      if (result.method === "resend") {
        setEmailConfirmOpen(false);
        toast({
          title: `${docLabel} emailed`,
          description: `Sent to ${result.recipient}.`,
        });
      } else {
        // Keep the error and PDF action *inside* the modal, where it remains
        // accessible (rather than a short-lived toast behind the modal).
        setEmailFailure({ jobId: job.id, message: result.message, file: result.file });
      }
    } catch (e: unknown) {
      if (e instanceof Error && e.name !== "AbortError") {
        toast({
          title: "Email failed. Please try again.",
          variant: "destructive",
        });
      }
    } finally {
      setSendingEmail(false);
    }
  };

  // "No such row" is a job that is gone or not theirs. Anything else, a dropped connection
  // included, is a failed read and says nothing about the job.
  const gone = !jobId || isJobGone(jobError);

  if (Desk && (isLoading || !job || job.status === "cancelled" || job.status === "aborted")) {
    let state: "loading" | "cancelled" | "aborted" | "gone" | "failed" = "loading";
    if (!isLoading && !job) state = gone ? "gone" : "failed";
    if (!isLoading && job) state = job.status === "cancelled" ? "cancelled" : "aborted";
    return <Desk jobId={jobId ?? ""} state={state} retry={() => refetchJob()} />;
  }

  if (isLoading) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <AppHeader title="POD Report" showBack onBack={goBack} />
        <DetailSkeleton sections={3} />
      </div>
    );
  }

  if (!job && !gone) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <AppHeader title="POD Report" showBack onBack={goBack} />
        <ListLoadError noun={online ? "this job" : "job"} online={online} onRetry={refetchJob} />
      </div>
    );
  }

  // Loading is over and there is no job (invalid id, archived, or RLS denies it):
  // a terminal state. It used to fall through to the skeleton and spin forever.
  if (!job) {
    return (
      <div className="min-h-screen bg-background flex flex-col">
        <AppHeader title="POD Report" showBack onBack={goBack} />
        <div className="p-4 flex flex-col items-center text-center gap-3 py-16">
          <p className="text-sm font-medium text-foreground">Job not found</p>
          <p className="text-[13px] text-muted-foreground max-w-xs">
            This job doesn't exist or you don't have access to it.
          </p>
          <Button variant="outline" className="min-h-[44px] rounded-lg mt-2" onClick={goBack}>
            Back
          </Button>
        </div>
      </div>
    );
  }

  if (job.status === "cancelled") {
    return <DriverJobLocked title="POD Report" heading="Job cancelled" message="A cancelled job has no proof of delivery." backTo={`/jobs/${job.id}`} backLabel="Back to job" />;
  }

  // An aborted collection is not a delivery. Never offer a POD, PDF, or
  // review workflow on the direct route, including to admins.
  if (job.status === "aborted") {
    return (
      <DriverJobLocked
        title="POD Report"
        heading="POD not applicable — collection aborted"
        message="The vehicle was not collected or delivered. Review the Abort record on the job instead."
        backTo={`/jobs/${job.id}`}
        backLabel="Back to job"
      />
    );
  }

  // Completed (POD approved) jobs are record-only for drivers — no POD access.
  if (isJobLockedForDriver(job.status, { isAdmin, isSuperAdmin })) {
    return <DriverJobLocked title="POD Report" heading={lockedJobHeading(job.status)} />;
  }

  // "View PODs" switched off in the user's profile.
  if (!canViewPod) {
    return (
      <DriverJobLocked
        title="POD Report"
        heading="POD not available"
        message="You don't have access to view PODs. Contact your admin if you need a copy."
        backTo={`/jobs/${job.id}`}
        backLabel="Back to job"
      />
    );
  }

  const ref = job.external_job_number || job.id.slice(0, 8).toUpperCase();
  const statusStyle = getStatusStyle(job.status);
  const pickup = job.inspections.find((i) => i.type === "pickup");
  const delivery = job.inspections.find((i) => i.type === "delivery");
  const pickupDamages = job.damage_items.filter(
    (d) => pickup && d.inspection_id === pickup.id
  );
  const deliveryDamages = job.damage_items.filter(
    (d) => delivery && d.inspection_id === delivery.id
  );
  // Canonicalise once: drop archived, isolate to current_run_id, dedupe by
  // strongest identity. Prevents the "duplicate placeholder boxes" bug
  // and stops legacy null-run photos flooding a reopened job's POD.
  const canonicalPhotos = canonicalisePhotos(
    job.photos,
    job.current_run_id ?? null,
  );
  const pickupPhotos = canonicalPhotos.filter((p) => p.type.startsWith("pickup_"));
  const deliveryPhotos = canonicalPhotos.filter((p) => p.type.startsWith("delivery_"));
  const damagePhotos = canonicalPhotos.filter((p) => p.type === "damage_close_up");

  // Stage 2: evidence health is advisory only on this surface — it does
  // not gate PDF generation today (would be a behavioural change). It
  // surfaces blockers/warnings to admins so duplicate/stale-run issues
  // are visible at a glance. RED/CRITICAL are still rendered as a banner.
  const evidenceHealth = evaluateEvidenceHealth({
    currentRunId: job.current_run_id ?? null,
    photos: job.photos,
    inspections: job.inspections,
    pendingUploads: null,
  });

  const pickupChecklistItems = getChecklistItems(pickup);
  const deliveryChecklistItems = getChecklistItems(delivery);

  // Stage 4 — POD operational readiness. Pure, no IO. Used for the
  // advisory banner AND to gate the "Confirm Review" completion button.
  const podReadiness = evaluatePodReadiness({
    currentRunId: job.current_run_id ?? null,
    photos: job.photos,
    inspections: job.inspections,
  });

  // Session-scoped admin override for blockers. When every blocker is
  // acknowledged, an admin can approve POD even if readiness was red.
  // (Hook itself is declared above the early return for hook-order stability.)
  const allBlockerCodes = [
    ...podReadiness.blockers.map((b) => b.code),
    ...evidenceHealth.blockers.map((b) => b.code),
  ];
  const uniqueBlockerCodes = Array.from(new Set(allBlockerCodes));
  const hasUnackedBlocker = uniqueBlockerCodes.some(
    (c) => !evidenceOverrides.acknowledgedCodes.includes(c),
  );
  const overrideActive =
    uniqueBlockerCodes.length > 0 && !hasUnackedBlocker;
  const effectiveSafeToApprove =
    podReadiness.safeToApprove || overrideActive;

  const closingWithOverride = overrideActive && !podReadiness.safeToApprove;

  const DetailRow = ({ label, value }: { label: string; value: string }) => (
    <div className="flex justify-between py-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <span className="text-xs font-medium text-foreground text-right">
        {value}
      </span>
    </div>
  );

  const paper = (
          <Card className="border border-border shadow-sm print:shadow-none print:border-none">
            <div className="flex items-center justify-between px-6 py-4 bg-foreground text-background rounded-t-lg print:rounded-none">
              <div className="flex flex-col">
                <span className="text-xs tracking-[0.15em] uppercase opacity-70">
                  Axentra Vehicle Logistics
                </span>
                <span className="text-lg font-semibold tracking-wide">
                  Proof of Delivery
                </span>
              </div>
              <div className="text-right text-xs">
                <div className="font-medium tracking-widest">AXENTRA</div>
                <div className="opacity-70">
                  Job <span className="font-mono">{ref}</span>
                </div>
                <div className="opacity-50 text-[10px]">
                  {safeDate(job.completed_at || new Date().toISOString())}
                </div>
              </div>
            </div>

            <div className="p-6 space-y-6 print:p-4 print:space-y-4">
              <Card className="p-4 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                  <UKPlate size="standard" reg={job.vehicle_reg} variant="rear" />
                  <span
                    style={{
                      backgroundColor: statusStyle.backgroundColor,
                      color: statusStyle.color,
                    }}
                    className="inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold uppercase leading-none"
                  >
                    {statusStyle.label}
                  </span>
                </div>
                <h3 className="text-sm font-semibold mb-2">Vehicle Details</h3>
                <div className="hidden print:block"><DetailRow label="Registration" value={job.vehicle_reg} /></div>
                <DetailRow
                  label="Make / Model"
                  value={`${job.vehicle_make} ${job.vehicle_model}`}
                />
                <DetailRow label="Colour" value={job.vehicle_colour} />
                {job.vehicle_year && <DetailRow label="Year" value={job.vehicle_year} />}
                <DetailRow label="Job ID" value={`Job ${ref}`} />
                <DetailRow
                  label="Route"
                  value={`${job.pickup_city || "—"} → ${job.delivery_city || "—"}`}
                />
                <DetailRow
                  label="Collection Status"
                  value={pickup ? "✓ Collected" : "Not collected"}
                />
                <DetailRow
                  label="Delivery Status"
                  value={delivery ? "✓ Delivered" : "Not delivered"}
                />
                <DetailRow
                  label="Assigned Driver"
                  value={job.resolvedDriverName || job.driver_name || "Unassigned"}
                />
              </Card>

              {/* Stage 4 — POD readiness advisory. Visible to admins so they
                  can see exactly why a POD cannot be approved/closed. */}
              {!Desk && <RoleScope admin>
                <div className="print:hidden">
                  <EvidenceHealthBanner
                    level={podReadiness.health.level}
                    title="POD Readiness"
                    blockers={podReadiness.blockers.slice(0, 3)}
                    warnings={podReadiness.warnings.slice(0, 3)}
                    // Same engine as Evidence Health above: don't list its
                    // items twice. Acknowledgements are shared by code.
                    hiddenCodes={[...evidenceHealth.blockers, ...evidenceHealth.warnings].map((x) => x.code)}
                    hiddenNote="Issues are listed in Evidence Health above."
                    summary={`${podReadiness.photoSummary.pickupCount} pickup · ${podReadiness.photoSummary.deliveryCount} delivery · ${podReadiness.photoSummary.duplicateCount} dup`}
                    acknowledgedCodes={evidenceOverrides.acknowledgedCodes}
                    onAcknowledge={evidenceOverrides.acknowledge}
                    onUnacknowledge={evidenceOverrides.unacknowledge}
                    footer={
                      <span>
                        Safe to approve:{" "}
                        <span className="font-semibold text-foreground">
                          {effectiveSafeToApprove ? "Yes" : "No"}
                        </span>
                        {overrideActive && (
                          <span className="text-primary"> (admin override)</span>
                        )}{" "}
                        · Safe to close job:{" "}
                        <span className="font-semibold text-foreground">
                          {podReadiness.safeToCloseJob || overrideActive ? "Yes" : "No"}
                        </span>
                        {podReadiness.missingSections.length > 0 && (
                          <>
                            {" "}· Missing: {podReadiness.missingSections.join(", ")}
                          </>
                        )}
                      </span>
                    }
                  />
                </div>
              </RoleScope>}

              {/* Confirm Review Button — admin only, for reviewable statuses,
                  AND only when POD readiness is safe to approve (or admin
                  has explicitly acknowledged every blocker). */}
              {!Desk && canConfirmReview && (
                <div className="print:hidden">
                  {closingWithOverride && (
                    <div className="mb-3 space-y-1.5">
                      <Label htmlFor="close-reason" className="text-xs">Why is this being closed with evidence missing?</Label>
                      <Textarea id="close-reason" value={closeReason} onChange={(e) => setCloseReason(e.target.value)} maxLength={500}
                        placeholder="e.g. Customer confirmed delivery by phone on 21 Dec" className="min-h-[72px] bg-card" />
                      <p className="text-[11px] text-muted-foreground">Kept on the job. If signatures are missing, driver pay accepts this in place of them.</p>
                    </div>
                  )}
                  <Button
                    className="w-full min-h-[48px] text-sm font-semibold gap-2"
                    onClick={() => void handleConfirmReview(closingWithOverride)}
                    disabled={confirmingReview || !effectiveSafeToApprove || (closingWithOverride && !reasonOk)}
                    title={
                      !effectiveSafeToApprove
                        ? "Resolve or acknowledge evidence blockers before approving"
                        : overrideActive
                          ? "Approving with admin override — blockers were acknowledged"
                          : undefined
                    }
                  >
                    {confirmingReview ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <CheckCircle className="h-4 w-4" />
                    )}
                    Confirm Review — Mark Complete
                    {closingWithOverride && (
                      <span className="ml-1 text-[10px] font-normal opacity-80">
                        (override)
                      </span>
                    )}
                  </Button>
                  {!effectiveSafeToApprove && (
                    <p className="text-[11px] text-destructive mt-1">
                      Approval is blocked while evidence health is{" "}
                      {podReadiness.health.level}. Acknowledge each blocker above to override.
                    </p>
                  )}
                </div>
              )}

              <Separator className="print:hidden" />

              <Card className="p-4 space-y-1">
                <h3 className="text-sm font-semibold mb-2">Pickup Details</h3>
                <DetailRow
                  label="Contact"
                  value={`${job.pickup_contact_name} (${job.pickup_contact_phone})`}
                />
                <DetailRow
                  label="Address"
                  value={`${job.pickup_address_line1}, ${job.pickup_city}, ${job.pickup_postcode}`}
                />
                {job.pickup_company && (
                  <DetailRow label="Company" value={job.pickup_company} />
                )}
                <DetailRow
                  label="Date / Time"
                  value={pickup ? safeDate(pickup.inspected_at) : "—"}
                />
                <DetailRow
                  label="Odometer"
                  value={
                    pickup?.odometer != null
                      ? pickup.odometer.toLocaleString("en-GB")
                      : "—"
                  }
                />
                <DetailRow
                  label="Fuel"
                  value={fuelLabel(pickup?.fuel_level_percent ?? null)}
                />
                <DetailRow label="Driver" value={pickup?.inspected_by_name && !/^\s*driver\s*$/i.test(pickup.inspected_by_name) ? pickup.inspected_by_name : (job.resolvedDriverName || job.driver_name || "—")} />
                <DetailRow label="Customer" value={pickup?.customer_name || "—"} />
                <DetailRow label="Damages" value={String(pickupDamages.length)} />
                <DetailRow label="Photos" value={String(pickupPhotos.length)} />
              </Card>

              {pickup && pickupChecklistItems.length > 0 && (
                <Card className="p-4 space-y-2">
                  <h3 className="text-sm font-semibold">Pickup Checklist</h3>
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-x-4 gap-y-0.5">
                    {pickupChecklistItems.map((item) => (
                      <div key={item.key} className="flex justify-between py-0.5">
                        <span className="text-xs text-muted-foreground">
                          {item.label}
                        </span>
                        <span className="text-xs font-medium text-foreground ml-2">
                          {yesNo(pickup[item.key] as string | null)}
                        </span>
                      </div>
                    ))}
                  </div>
                  {pickup.notes && (
                    <p className="text-xs mt-2">
                      <span className="font-medium">Notes:</span>{" "}
                      <span className="text-muted-foreground">{pickup.notes}</span>
                    </p>
                  )}
                </Card>
              )}

              <Card className="p-4 space-y-1">
                <h3 className="text-sm font-semibold mb-2">Delivery Details</h3>
                <DetailRow
                  label="Contact"
                  value={`${job.delivery_contact_name} (${job.delivery_contact_phone})`}
                />
                <DetailRow
                  label="Address"
                  value={`${job.delivery_address_line1}, ${job.delivery_city}, ${job.delivery_postcode}`}
                />
                {job.delivery_company && (
                  <DetailRow label="Company" value={job.delivery_company} />
                )}
                <DetailRow
                  label="Date / Time"
                  value={delivery ? safeDate(delivery.inspected_at) : "—"}
                />
                <DetailRow
                  label="Odometer"
                  value={
                    delivery?.odometer != null
                      ? delivery.odometer.toLocaleString("en-GB")
                      : "—"
                  }
                />
                <DetailRow
                  label="Fuel"
                  value={fuelLabel(delivery?.fuel_level_percent ?? null)}
                />
                <DetailRow label="Driver" value={delivery?.inspected_by_name && !/^\s*driver\s*$/i.test(delivery.inspected_by_name) ? delivery.inspected_by_name : (job.resolvedDriverName || job.driver_name || "—")} />
                <DetailRow label="Customer" value={delivery?.customer_name || "—"} />
                <DetailRow label="Damages" value={String(deliveryDamages.length)} />
                <DetailRow label="Photos" value={String(deliveryPhotos.length)} />
              </Card>

              {delivery && deliveryChecklistItems.length > 0 && (
                <Card className="p-4 space-y-2">
                  <h3 className="text-sm font-semibold">Delivery Checklist</h3>
                  <div className="grid grid-cols-2 md:grid-cols-3 gap-x-4 gap-y-0.5">
                    {deliveryChecklistItems.map((item) => (
                      <div key={item.key} className="flex justify-between py-0.5">
                        <span className="text-xs text-muted-foreground">
                          {item.label}
                        </span>
                        <span className="text-xs font-medium text-foreground ml-2">
                          {yesNo(delivery[item.key] as string | null)}
                        </span>
                      </div>
                    ))}
                  </div>
                  {delivery.notes && (
                    <p className="text-xs mt-2">
                      <span className="font-medium">Notes:</span>{" "}
                      <span className="text-muted-foreground">{delivery.notes}</span>
                    </p>
                  )}
                </Card>
              )}

              {(pickupDamages.length > 0 || deliveryDamages.length > 0) && (
                <Card className="p-4 space-y-2">
                  <h3 className="text-sm font-semibold">Damage Summary</h3>
                  {[...pickupDamages, ...deliveryDamages].map((d) => (
                    <div key={d.id} className="flex justify-between text-xs py-0.5">
                      <span className="text-muted-foreground">
                        {savedDamageLabel(d).label}: {savedDamageDescription(d)}
                      </span>
                      {d.notes && (
                        <span className="text-muted-foreground ml-2 italic">
                          {d.notes}
                        </span>
                      )}
                    </div>
                  ))}
                </Card>
              )}

              <Card className="p-4 space-y-4">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold">Photos</h3>
                  {(isAdmin || isSuperAdmin) && (
                    <div className="flex gap-1.5">
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs gap-1"
                        disabled={downloadingPhotos || pickupPhotos.length === 0}
                        onClick={() =>
                          handleDownloadPhotos(pickupPhotos, `${ref}_Collection`)
                        }
                      >
                        <Images className="w-3 h-3" />
                        Collection
                      </Button>
                      <Button
                        size="sm"
                        variant="outline"
                        className="h-8 text-xs gap-1"
                        disabled={downloadingPhotos || deliveryPhotos.length === 0}
                        onClick={() =>
                          handleDownloadPhotos(deliveryPhotos, `${ref}_Delivery`)
                        }
                      >
                        <Images className="w-3 h-3" />
                        Delivery
                      </Button>
                    </div>
                  )}
                </div>

                <PhotoViewer
                  title="Collection Photos"
                  totalExpected={pickupPhotos.length}
                  onRetry={handleRetryPhotos}
                  photos={pickupPhotos
                    .map((p) => ({
                      id: p.id,
                      url: resolvedPhotos[p.id] || "",
                      label:
                        p.label ||
                        p.type.replace("pickup_", "").replace(/_/g, " "),
                    }))
                    .filter((p) => !!p.url)}
                />

                <PhotoViewer
                  title="Delivery Photos"
                  totalExpected={deliveryPhotos.length}
                  onRetry={handleRetryPhotos}
                  photos={deliveryPhotos
                    .map((p) => ({
                      id: p.id,
                      url: resolvedPhotos[p.id] || "",
                      label:
                        p.label ||
                        p.type.replace("delivery_", "").replace(/_/g, " "),
                    }))
                    .filter((p) => !!p.url)}
                />

                <PhotoViewer
                  title="Damage Close-ups"
                  totalExpected={damagePhotos.length}
                  onRetry={handleRetryPhotos}
                  photos={damagePhotos
                    .map((p) => ({
                      id: p.id,
                      url: resolvedPhotos[p.id] || "",
                      label: p.label || "Damage",
                    }))
                    .filter((p) => !!p.url)}
                />

                <p className="text-[11px] text-muted-foreground pt-1">
                  Full-resolution images are stored securely within Axentra and
                  can be supplied on request.
                </p>
              </Card>

              <Card className="p-4 space-y-3">
                <h3 className="text-sm font-semibold">Signatures</h3>
                <div className="grid gap-4 grid-cols-2 md:grid-cols-4">
                  <SignatureCard
                    label="Pickup Driver"
                    name={pickup?.inspected_by_name && !/^\s*driver\s*$/i.test(pickup.inspected_by_name) ? pickup.inspected_by_name : (job.resolvedDriverName || job.driver_name)}
                    url={resolvedSignatures["pickup_driver"] ?? null}
                    slot="pickup_driver"
                  />
                  <SignatureCard
                    label="Pickup Customer"
                    name={pickup?.customer_name}
                    url={resolvedSignatures["pickup_customer"] ?? null}
                    slot="pickup_customer"
                  />
                  <SignatureCard
                    label="Delivery Driver"
                    name={delivery?.inspected_by_name && !/^\s*driver\s*$/i.test(delivery.inspected_by_name) ? delivery.inspected_by_name : (job.resolvedDriverName || job.driver_name)}
                    url={resolvedSignatures["delivery_driver"] ?? null}
                    slot="delivery_driver"
                  />
                  <SignatureCard
                    label="Delivery Customer"
                    name={delivery?.customer_name}
                    url={resolvedSignatures["delivery_customer"] ?? null}
                    slot="delivery_customer"
                  />
                </div>
              </Card>

              <Card className="p-4 space-y-2 text-xs text-muted-foreground">
                <p>
                  This Proof of Delivery report was generated by the Axentra Vehicle
                  Logistics system.
                </p>
                <p>
                  Report reference: <span className="font-mono">{ref}</span> •
                  Generated: {safeDate(new Date().toISOString())}
                </p>
                <p className="text-[10px] opacity-70">
                  All images and data are stored securely. Unauthorised reproduction
                  is prohibited.
                </p>
              </Card>
            </div>
          </Card>
  );
  const dialogs = (<>
      {readyPdf?.jobId === job.id && (
        <PodFileDialog file={readyPdf.file} action={readyPdf.action} onClose={() => setReadyPdf(null)} />
      )}
      <PodEmailConfirmDialog
        open={emailConfirmOpen}
        onOpenChange={(open) => {
          setEmailConfirmOpen(open);
          if (!open) setEmailFailure(null);
        }}
        sendFailure={emailFailure?.jobId === job.id ? {
          message: emailFailure.message,
          onSharePdf: () => {
            setEmailConfirmOpen(false);
            setReadyPdf({ jobId: job.id, file: emailFailure.file, action: "share" });
            setEmailFailure(null);
          },
        } : undefined}
        defaultEmail={
          emailKind === "collection"
            ? job.pickup_contact_email || job.delivery_contact_email || ""
            : job.delivery_contact_email || job.pickup_contact_email || ""
        }
        documentLabel={emailKind === "collection" ? `Job ${ref}'s Proof of Collection` : `Job ${ref}'s POD`}
        sending={sendingEmail}
        onConfirm={handleConfirmedEmailPdf}
      />
  </>);

  if (Desk) return (
    <Desk jobId={job.id} state="ready" retry={() => refetchJob()} ready={{
      job, paper, dialogs, canClose: effectiveSafeToApprove, needsClosing: !!canConfirmReview, closing: confirmingReview, onClose: () => void handleConfirmReview(closingWithOverride), reason: closingWithOverride ? { value: closeReason, set: setCloseReason, ok: reasonOk } : null,
      preparing: pdfLoading, sending: sendingEmail, onEmail: handleEmailPdf, onEmailCollection: pickup ? handleEmailPoc : null, onDownload: () => void handlePreparePdf("download"), overrides: evidenceOverrides,
    }} />
  );

  return (
    <div className="min-h-screen bg-muted flex flex-col print:bg-white">
      <div className="print:hidden">
        <AppHeader title="POD Report" showBack onBack={goBack}>
          {/* Email is the primary action; the rest live in an overflow menu
              so four icon+text buttons no longer overflow the mobile header. */}
          <div className="flex items-center gap-1">
            <Button
              size="sm"
              variant="ghost"
              className="gap-1"
              onClick={handleEmailPdf}
              disabled={pdfLoading || sendingEmail}
            >
              {pdfLoading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
              {pdfLoading ? "Preparing PDF…" : "Email POD"}
            </Button>
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <Button size="icon" variant="ghost" className="h-9 w-9" aria-label="More POD actions">
                  <MoreVertical className="h-4 w-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {job.inspections.some((i) => i.type === "pickup") && (
                  <DropdownMenuItem onClick={handleEmailPoc} disabled={pdfLoading || sendingEmail}>
                    <Mail className="h-4 w-4 mr-2" /> Email Proof of Collection
                  </DropdownMenuItem>
                )}
                <DropdownMenuItem onClick={() => void handlePreparePdf("download")} disabled={pdfLoading || sendingEmail}>
                  <FileDown className="h-4 w-4 mr-2" /> Download PDF
                </DropdownMenuItem>
                <DropdownMenuItem onClick={() => void handlePreparePdf("share")} disabled={pdfLoading || sendingEmail}>
                  <Share2 className="h-4 w-4 mr-2" /> Share PDF
                </DropdownMenuItem>
                {(isAdmin || isSuperAdmin) && (
                  <DropdownMenuItem onClick={() => navigate(`/invoice/new?jobId=${jobId}`)}>
                    <Receipt className="h-4 w-4 mr-2" /> Create invoice
                  </DropdownMenuItem>
                )}
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        </AppHeader>
      </div>

      <main className="flex-1 overflow-y-auto">
        <div className="max-w-4xl mx-auto py-6 px-3 sm:px-6 space-y-4 print:py-0 print:px-0">
          <RoleScope admin>
            <div className="print:hidden">
              <EvidenceHealthBanner
                level={evidenceHealth.level}
                title="Evidence Health"
                blockers={evidenceHealth.blockers}
                warnings={evidenceHealth.warnings}
                hideWhenGreen
                acknowledgedCodes={evidenceOverrides.acknowledgedCodes}
                onAcknowledge={evidenceOverrides.acknowledge}
                onUnacknowledge={evidenceOverrides.unacknowledge}
              />
            </div>
          </RoleScope>
          {paper}
        </div>
      </main>

      {dialogs}
    </div>
  );
};