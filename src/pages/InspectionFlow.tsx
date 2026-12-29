import { isJobGone } from "@/lib/jobLoad";
import { ListLoadError } from "@/components/ListLoadError";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { VehicleIdentity } from "@/components/ui-kit/VehicleIdentity";
import { badgePilotEnabled } from "@/lib/vehicleBadges";
import { VehicleComplianceCard } from "@/features/jobs/components/VehicleComplianceCard";
import { DriverMotBanner } from "@/features/jobs/components/DriverMotBanner";
import { useState, useRef, useCallback, useEffect, useMemo } from "react";
import { AppHeader } from "@/components/AppHeader";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { DriverNote } from "@/components/ui-kit/DriverNote";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { DamageInspector } from "@/features/damage/components/DamageInspector";
import { resolveBodyType, type BodyType } from "@/features/damage/bodyTypes";
import { useCatalogueBodyType } from "@/features/damage/useCatalogueBodyType";
import {
  attachRestoredPhotos,
  damageClientIds,
  damageLabel,
  damagePhotoFiles,
  sanitiseRestoredDamages,
  serialiseDamagesForDraft,
} from "@/features/damage/damageModel";
import { PhotoLabelModal } from "@/components/PhotoLabelModal";
import { FullScreenSignature } from "@/components/FullScreenSignature";
import { signatureDraftKey, clearSignatureDrafts, clearSignerDraft, readSignatureDraft, signatureToFile, type SignatureStrokeData } from "@/lib/signatureDraft";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import { useInAppCamera } from "@/hooks/useInAppCamera";
import { isTooDark, measurePhotoBrightness, prepareCapturedPhoto } from "@/lib/capturedPhoto";
import { clearActiveInspection, markActiveInspection } from "@/lib/activeInspection";
import {
  ChevronLeft,
  ChevronRight,
  Camera,
  X,
  Loader2,
  Plus,
  Trash2,
  AlertTriangle,
  UserRound,
  Users,
  Smartphone,
  CheckCircle2,
  PenLine,
  MessageSquareText,
} from "lucide-react";
import { useJob, useSubmitInspection } from "@/hooks/useJobs";
import { correctionEvidence, prefillCorrection } from "@/features/inspection/correction";
import { isReopenedInspection } from "@/lib/inspectionTransitions";
import { claimJob } from "@/features/inspection/claimJob";
import { uploadInspectionSignatures } from "@/lib/uploadInspectionSignatures";
import {
  stagePendingUpload,
  promoteSubmissionSession,
  discardSubmissionSession,
} from "@/lib/pendingUploads";
import { enqueueSubmission, isNetworkError, markSubmissionNeedsAttention } from "@/lib/submitQueue";
import { toast } from "@/hooks/use-toast";
import { logClientEvent } from "@/lib/logger";
import type {
  Job,
  InspectionType,
  DamageItemDraft,
  AdditionalPhotoDraft,
} from "@/lib/types";
import * as api from "@/lib/api";
import { PhotoViewer } from "@/components/PhotoViewer";
import { UKPlate } from "@/components/UKPlate";
import { EvidenceStatusBadges } from "@/components/EvidenceStatusBadges";
import { StorageFailureCard } from "@/components/StorageFailureCard";
import { useAuth } from "@/context/AuthContext";
import { saveDraft, loadDraft, clearDraft, draftKey } from "@/lib/autosave";
import { decideDraftRestore } from "@/features/inspection/draftRestore";
import { hapticError } from "@/lib/haptics";
import { useBackSteps } from "@/hooks/useBackLayer";
import { clearBackLayers } from "@/lib/backStack";
import { SuccessMoment, type SuccessMomentVariant } from "@/components/SuccessMoment";
import { notifyPodSubmitted } from "@/lib/pushApi";
import {
  loadPhotoDraft,
  saveStandardPhoto as savePhotoDraftStandard,
  removeStandardPhoto as removePhotoDraftStandard,
  saveAdditionalPhoto as savePhotoDraftAdditional,
  saveDamagePhoto as savePhotoDraftDamage,
  removeDamagePhotos as removePhotoDraftDamage,
  removeAdditionalPhoto as removePhotoDraftAdditional,
  clearPhotoDraft,
  storedToFile,
} from "@/lib/photoDraftStore";
import {
  probeLocalStorageHealth,
  logStorageSubmitFailure,
  type StorageHealth,
  type StorageFailure,
} from "@/lib/storageDiagnostics";

import { JOB_STATUS } from "@/lib/statusConfig";
import { useEvidenceCapture } from "@/hooks/useEvidenceCapture";
import { useDriverGate } from "@/hooks/useDriverGate";
import { parseLegacyType } from "@/lib/evidence/legacyAdapter";
import { isFeatureEnabled } from "@/lib/featureFlags";
import {
  type InspectionFormState,
  INITIAL_INSPECTION_FORM,
  PHOTO_TYPES_BY_INSPECTION,
  missingStandardPhotos,
  REVIEW_CHECKLIST,
  SAVED_PICKUP_FIELDS,
  getTotalSteps,
  INSPECTION_STEP_ORDER_VERSION,
  restoreInspectionStep,
  getSignatureStepNumber,
  validateInspectionStep,
  validateBeforeSubmit as validateBeforeSubmitPure,
  buildInspectionPayload,
  buildDamageItemsPayload,
} from "@/features/inspection/inspectionFormConfig";



/**
 * Presentational frame for one signer. Declared at module level so its type
 * is stable across renders: the signing control passed as a child keeps its
 * editor state across re-renders. The status pill reflects confirmed ink only.
 */
function SignerCard({
  icon, title, description, signed, onClear, children,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  signed: boolean;
  onClear: () => void;
  children: React.ReactNode;
}) {
  return (
    <Card className="space-y-3 rounded-2xl p-3 sm:p-4">
      <div className="flex items-start gap-3">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10 text-primary">{icon}</span>
        <div className="min-w-0 flex-1">
          <h3 className="text-base font-semibold leading-tight">{title}</h3>
          <p className="text-[13px] text-muted-foreground">{description}</p>
        </div>
        <span
          className={
            signed
              ? "inline-flex shrink-0 items-center gap-1 rounded-full bg-success/10 px-2.5 py-1 text-xs font-semibold text-success"
              : "inline-flex shrink-0 items-center gap-1 rounded-full bg-muted px-2.5 py-1 text-xs font-semibold text-muted-foreground"
          }
        >
          {signed ? <CheckCircle2 className="h-3.5 w-3.5" /> : <PenLine className="h-3.5 w-3.5" />}
          {signed ? "Signed" : "Not signed"}
        </span>
      </div>
      {children}
      {signed && (
        <div className="flex justify-end">
          <Button variant="outline" size="sm" className="h-11 shrink-0 gap-1.5" aria-label={`Clear ${title.toLowerCase()} signature`} onClick={onClear}>
            <Trash2 className="h-3.5 w-3.5" /> Clear
          </Button>
        </div>
      )}
    </Card>
  );
}

/**
 * Large tap-target single choice (replaces bare radio lists on the inspection
 * steps). A real ARIA radiogroup: selected state is announced and shown by
 * fill + check, not colour alone. Module-level so its type is stable and the
 * step's other inputs never remount. Values are passed through unchanged.
 */
function ChoiceChips({
  label, value, options, onChange, idPrefix, required, columns, hideLabel,
}: Readonly<{
  label: string;
  value: string;
  options: readonly string[];
  onChange: (v: string) => void;
  idPrefix: string;
  required?: boolean;
  /** fixed column count for short option sets (e.g. Yes/No/N/A) */
  hideLabel?: boolean;
  columns?: 2 | 3 | 5;
}>) {
  const grid = columns === 2 ? "grid grid-cols-2" : columns === 3 ? "grid grid-cols-3" : columns === 5 ? "grid grid-cols-5" : "flex flex-wrap";
  return (
    <div>
      <p id={`label-${idPrefix}`} className={hideLabel ? "sr-only" : "mb-2 text-sm font-medium text-foreground"}>
        {label}{required ? " *" : ""}
      </p>
      <div role="radiogroup" aria-labelledby={`label-${idPrefix}`} className={`${grid} gap-2`}>
        {options.map((opt) => {
          const on = value === opt;
          return (
            <button
              key={opt}
              id={`${idPrefix}-${opt}`}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => onChange(opt)}
              className={
                "inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border px-3 text-sm font-medium transition-colors " +
                (on
                  ? "border-primary bg-primary text-primary-foreground shadow-sm"
                  : "border-border bg-card text-foreground hover:bg-muted active:bg-muted")
              }
            >
              {on && <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden />}
              {opt}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/** Card that groups related fields on an inspection step. */
function StepSection({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <Card className="space-y-4 rounded-2xl p-4">
      <div>
        <h3 className="text-base font-semibold leading-tight">{title}</h3>
        {description && <p className="text-[13px] text-muted-foreground">{description}</p>}
      </div>
      {children}
    </Card>
  );
}

const YES_NO_NA = ["Yes", "No", "N/A"] as const;

const STEP_NAMES: Record<InspectionType, string[]> = {
  pickup: ["Odometer & Fuel", "Checklist", "Photos", "Vehicle Damage", "Signatures", "Review"],
  delivery: ["Odometer & Fuel", "Photos", "Vehicle Damage", "Signatures", "Review"],
};

function InspectionVehicleHeader({ step, registration, make, model }: Readonly<{
  step: number;
  registration?: string | null;
  make?: string | null;
  model?: string | null;
}>) {
  if (step !== 1 || !registration) return null;
  return (
    <div className="px-4 pt-3 flex flex-wrap items-center justify-center gap-x-3 gap-y-1">
      {badgePilotEnabled() && (make || model) && (
        <div className="min-w-0 flex-auto">
          <VehicleIdentity make={make} model={model} showBadge />
        </div>
      )}
      <UKPlate size="compact" reg={registration} />
    </div>
  );
}

export const InspectionFlow = () => {
  const navigate = useNavigate();
  const { canUseGallery, user, isAdmin, isSuperAdmin } = useAuth();
  const [motRefresh, setMotRefresh] = useState(0);
  const { jobId, inspectionType } = useParams<{
    jobId: string;
    inspectionType: string;
  }>();

  const type: InspectionType =
    (inspectionType as InspectionType) === "delivery" ? "delivery" : "pickup";

  // Role-based: only admin can pick from gallery; drivers get camera only
  const captureAttr = canUseGallery ? undefined : ("environment" as const);
  // Android can kill the page while its camera app is open, losing the photo.
  const { intercept: interceptCamera, camera } = useInAppCamera(canUseGallery ? "Gallery" : "Phone camera");

  // ─── Memoized derived data ─────────────────────────────────────────

  const online = useOnlineStatus();
  const { data: job, isLoading: jobLoading, error: jobError, refetch: refetchJob } = useJob(jobId ?? "");
  const submitMutation = useSubmitInspection();
  const catalogueBodyType = useCatalogueBodyType(
    (job as { catalogue_image_path?: string | null } | undefined)?.catalogue_image_path ?? null,
  );
  const driverGate = useDriverGate();

  // ── Evidence v2 (flag-gated capture-time save + background upload) ──
  // When ON, standard/additional photos are durably saved + queued the moment
  // the driver accepts them; the legacy stage-at-submit pipeline is skipped
  // for exactly those photos (and remains the fallback if a capture-time save
  // fails). Damage close-ups always use the legacy path — their linkage to
  // damage_items is only known at submit. Flag OFF (default) = zero change.
  const { enabled: evidenceV2, capture: captureEvidence, removeIfNotUploaded } =
    useEvidenceCapture();
  /** Standard photo keys owned by the v2 pipeline this session. */
  const v2StandardKeys = useRef<Set<string>>(new Set());
  /** Additional photos owned by v2: tempId → evidence localId. */
  const v2AdditionalIds = useRef<Map<string, string>>(new Map());

  const [currentStep, setCurrentStep] = useState(1);
  const [showConfirmationModal, setShowConfirmationModal] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  // Set only after a submit genuinely succeeded (or was durably queued
  // offline); the overlay shows briefly, then its onDone runs the exact
  // navigation the success path used to run inline.
  const [successMoment, setSuccessMoment] = useState<{
    variant: SuccessMomentVariant;
    dest: string;
  } | null>(null);
  const [showDraftPrompt, setShowDraftPrompt] = useState(false);
  // Tracks that we're in an active editing session — prevents draft modal
  // from re-appearing after camera/photo capture or screen rotation causes a remount.
  // Backed by sessionStorage so it survives orientation-change remounts.
  const sessionKey = `axentra.inspection.session.${jobId}.${type}`;
  const sessionActive = useRef(
    typeof window !== "undefined" && sessionStorage.getItem(sessionKey) === "1"
  );
  const markSessionActive = useCallback(() => {
    sessionActive.current = true;
    try { sessionStorage.setItem(sessionKey, "1"); } catch { /* quota */ }
  }, [sessionKey]);

  // Photo label modal state
  const [pendingPhotoFile, setPendingPhotoFile] = useState<File | null>(null);
  const [pendingPhotoPreview, setPendingPhotoPreview] = useState<string | null>(null);
  const [showPhotoLabelModal, setShowPhotoLabelModal] = useState(false);

  // Confirmed vectors outlive the editor and inspection step, even if storage is full.
  const driverSignatureKey = jobId ? signatureDraftKey(type, jobId, "driver") : undefined;
  const customerSignatureKey = jobId ? signatureDraftKey(type, jobId, "customer") : undefined;
  const [driverSignature, setDriverSignature] = useState<SignatureStrokeData | null>(null);
  const [customerSignature, setCustomerSignature] = useState<SignatureStrokeData | null>(null);
  const driverSigned = Boolean(driverSignature);
  const customerSigned = Boolean(customerSignature);

  // Eagerly-captured signature File objects — stored when leaving the signature step
  const [driverSigFile, setDriverSigFile] = useState<File | null>(null);
  const [customerSigFile, setCustomerSigFile] = useState<File | null>(null);
  // Prevents double-tap on Next while async signature capture runs
  const [capturing, setCapturing] = useState(false);
  // The phone's Back button goes back one step at a time, then leaves.
  useBackSteps(currentStep - 1, () => {
    if (submitting || capturing || successMoment) return false;
    setCurrentStep((s) => Math.max(1, s - 1));
  });

  // Additional photos label (lifted out of PhotosStep to avoid remount)
  const [newPhotoLabel, setNewPhotoLabel] = useState("");
  const [stepError, setStepError] = useState<string | null>(null);

  // Local-storage health: probed when entering the review step and after a
  // failed submit. If `blocked`, the Submit button is disabled and a
  // persistent recovery banner is shown. Memory-only fallback is intentionally
  // NOT supported — submitting without durable photo evidence is forbidden.
  const [storageHealth, setStorageHealth] = useState<StorageHealth | null>(null);
  const [submitStorageFailure, setSubmitStorageFailure] = useState<StorageFailure | null>(null);
  const [probing, setProbing] = useState(false);
  // Retry-in-progress flag for the canonical StorageFailureCard.
  // Distinct from `submitting` so the rest of the submit button UX stays
  // unchanged on first attempt.
  const [retryingStaging, setRetryingStaging] = useState(false);

  const [formState, setFormState] = useState<InspectionFormState>(INITIAL_INSPECTION_FORM);
  // Standard-photo keys whose latest capture measured as too dark (UI hint only).
  const [darkPhotoKeys, setDarkPhotoKeys] = useState<Set<string>>(() => new Set());

  const totalSteps = getTotalSteps(type);
  const saved = useMemo(() => correctionEvidence(job, type), [job, type]);
  const savedDamageCount = saved?.damages.length ?? 0;
  const filledInspection = useRef<string>();
  useEffect(() => {
    if (!saved || filledInspection.current === saved.inspection.id) return;
    filledInspection.current = saved.inspection.id;
    setFormState(prev => prefillCorrection(prev, saved));
  }, [saved]);

  // Diagram family: manual choice (this draft) → job's recorded body type →
  // trusted catalogue entry → ask. Never defaults to "saloon"; the job record
  // itself is never modified from here.
  const bodyTypeResolution = useMemo(
    () =>
      resolveBodyType({
        manual: formState.bodyTypeOverride,
        jobVehicleType: job?.vehicle_type ?? null,
        catalogueBodyType,
        make: job?.vehicle_make ?? null,
        model: job?.vehicle_model ?? null,
      }),
    [formState.bodyTypeOverride, job?.vehicle_type, catalogueBodyType, job?.vehicle_make, job?.vehicle_model],
  );
  const pickupReferenceDamages = useMemo(() => {
    if (!job) return [];
    const pickup = job.inspections?.find((i) => i.type === "pickup" && !(i as { archived_at?: string | null }).archived_at);
    return pickup ? job.damage_items.filter((d) => d.inspection_id === pickup.id) : [];
  }, [job]);

  // Probe local storage health EARLY — on mount and at the photo step,
  // not just at review. This surfaces blocked Safari / private-mode /
  // quota issues BEFORE the driver invests time capturing photos.
  // Re-runs on entering the review step as the final guard.
  useEffect(() => {
    let cancelled = false;
    const photoStep = type === "pickup" ? 3 : 2;
    const probePoints = new Set([1, photoStep, totalSteps]);
    if (!probePoints.has(currentStep)) return;

    setProbing(true);
    probeLocalStorageHealth().then((h) => {
      if (!cancelled) {
        setStorageHealth(h);
        setProbing(false);
      }
    });
    return () => { cancelled = true; };
  }, [currentStep, totalSteps, type]);

  // ─── Memoized derived data (avoid recomputing on every render) ─────
  const standardPhotoCount = useMemo(
    () => Object.values(formState.standardPhotos).filter(Boolean).length,
    [formState.standardPhotos]
  );

  const capturedPhotos = useMemo(
    () => ({
      urls: formState.standardPhotoUrls,
      additional: formState.additionalPhotos,
    }),
    [formState.standardPhotoUrls, formState.additionalPhotos]
  );

  // ─── New step starts at its heading ───
  // Next/Previous swap the step in place, so the window kept the previous
  // step's offset and the driver landed partway down the new step (its title
  // above the screen). Skip the first run so mount/restore don't jump.
  const stepScrollReady = useRef(false);
  useEffect(() => {
    if (!stepScrollReady.current) {
      stepScrollReady.current = true;
      return;
    }
    window.scrollTo({ top: 0, left: 0, behavior: "auto" });
  }, [currentStep]);

  // ─── AUTOSAVE: save draft on every form change ───
  const dk = jobId ? draftKey(type, jobId) : "";

  /** Restored JSON damages + any close-ups already re-attached from IndexedDB. */
  const mergeRestoredDamages = (current: DamageItemDraft[], raw: unknown): DamageItemDraft[] => {
    const restored = sanitiseRestoredDamages(raw);
    const byId = new Map(current.map((d) => [d.tempId, d]));
    return restored.map((d) => {
      const live = byId.get(d.tempId);
      return live?.photos?.length ? { ...d, photos: live.photos } : d;
    });
  };

  useEffect(() => {
    if (!dk || !sessionActive.current || !job || job.status === JOB_STATUS.ABORTED) return;
    // Only save serializable fields (exclude File objects)
    const { standardPhotos, additionalPhotos, damages, ...serializable } = formState;
    // Damage close-up Files live in IndexedDB (photoDraftStore); the JSON
    // draft only keeps their ids so they can be re-attached on restore.
    const draftPayload = { ...serializable, damages: serialiseDamagesForDraft(damages), _currentStep: currentStep, _stepOrderVersion: INSPECTION_STEP_ORDER_VERSION };
    const timer = setTimeout(() => saveDraft(dk, draftPayload), 500);
    return () => clearTimeout(timer);
  }, [formState, currentStep, dk, job?.status]);

  // ─── INTERRUPTION MARKER ───
  // While this screen is open, remember it so that if Android closes the
  // app (e.g. while the camera is open) the app reopens here rather than on
  // the home screen. A normal exit unmounts and clears it; a killed page
  // never unmounts, which is how start-up knows it was interrupted. Refreshed
  // on every form change so a long inspection never looks stale.
  const location = useLocation();
  const inspectionPath = location.pathname;
  useEffect(() => {
    if (!job || job.status === JOB_STATUS.ABORTED) {
      clearActiveInspection(inspectionPath);
      return;
    }
    markActiveInspection(inspectionPath, user?.id ?? null);
  }, [inspectionPath, formState, currentStep, user?.id, job?.status]);
  useEffect(() => () => clearActiveInspection(inspectionPath), [inspectionPath]);
  const resumedAfterRestart =
    (location.state as { resumeAfterRestart?: boolean } | null)?.resumeAfterRestart === true;

  // ─── DRAFT RESTORE: check on mount (once) ───
  // Silent for a same-session remount (rotation, in-app back-and-forth, iOS
  // reloading the tab), a just-saved draft, or a restart we resumed; prompt
  // only for a genuinely earlier session. See decideDraftRestore.
  useEffect(() => {
    if (!dk) return;
    const draft = loadDraft<Record<string, unknown>>(dk);
    setDriverSignature(null);
    setCustomerSignature(null);
    setDriverSigFile(null);
    setCustomerSigFile(null);
    const decision = decideDraftRestore({
      draft,
      sessionActive: sessionActive.current,
      resumedAfterRestart,
      now: Date.now(),
    });
    if (decision === "prompt") {
      setShowDraftPrompt(true);
      return;
    }
    if (decision === "silent" || sessionActive.current) {
      setDriverSignature(readSignatureDraft(driverSignatureKey));
      setCustomerSignature(readSignatureDraft(customerSignatureKey));
    }
    if (decision === "silent" && draft?.data) {
      const { _currentStep, _stepOrderVersion, ...fields } = draft.data;
      setFormState(prev => ({ ...prev, ...fields, damages: mergeRestoredDamages(prev.damages, fields.damages) }));
      const restoredStep = restoreInspectionStep(type, _currentStep, _stepOrderVersion);
      if (restoredStep !== null) setCurrentStep(restoredStep);
    }
    markSessionActive();
  }, [dk, driverSignatureKey, customerSignatureKey]);

  const handleRestoreDraft = () => {
    if (!dk) return;
    const draft = loadDraft<Record<string, unknown>>(dk);
    if (draft?.data) {
      setDriverSignature(readSignatureDraft(driverSignatureKey));
      setCustomerSignature(readSignatureDraft(customerSignatureKey));
      const { _currentStep, _stepOrderVersion, ...fields } = draft.data;
      setFormState(prev => ({ ...prev, ...fields, damages: mergeRestoredDamages(prev.damages, fields.damages) }));
      const restoredStep = restoreInspectionStep(type, _currentStep, _stepOrderVersion);
      if (restoredStep !== null) setCurrentStep(restoredStep);
      toast({ title: "Draft restored.", variant: "info" });
    }
    markSessionActive();
    setShowDraftPrompt(false);
  };

  const handleDiscardDraft = () => {
    if (dk) clearDraft(dk);
    setDriverSignature(null);
    setCustomerSignature(null);
    setDriverSigFile(null);
    setCustomerSigFile(null);
    if (jobId) { void clearPhotoDraft(type, jobId); clearSignatureDrafts(type, jobId); }
    markSessionActive();
    setShowDraftPrompt(false);
  };

  // ─── PHOTO DRAFT REHYDRATION ───
  // Files (camera captures) cannot be persisted to localStorage. They live
  // in IndexedDB via photoDraftStore. On mount, pull any stored blobs back
  // into form state and recreate fresh blob: object URLs for previews.
  // This runs once per (jobId, type) — guarded so we never overwrite
  // newly captured photos in this session.
  const photosHydrated = useRef(false);
  useEffect(() => {
    if (!jobId || photosHydrated.current) return;
    photosHydrated.current = true;
    let cancelled = false;
    (async () => {
      const draft = await loadPhotoDraft(type, jobId);
      if (cancelled || !draft) return;
      setFormState((prev) => {
        // Don't clobber anything captured in this session.
        const nextStandardPhotos = { ...prev.standardPhotos };
        const nextStandardUrls = { ...prev.standardPhotoUrls };
        for (const stored of draft.standardPhotos) {
          if (nextStandardPhotos[stored.key]) continue;
          const file = storedToFile(stored);
          nextStandardPhotos[stored.key] = file;
          nextStandardUrls[stored.key] = URL.createObjectURL(file);
        }
        const existingTempIds = new Set(prev.additionalPhotos.map((p) => p.tempId));
        const restoredAdditional: AdditionalPhotoDraft[] = draft.additionalPhotos
          .filter((p) => !existingTempIds.has(p.tempId))
          .map((p) => {
            const file = storedToFile(p);
            return {
              tempId: p.tempId,
              file,
              label: p.label,
              previewUrl: URL.createObjectURL(file),
            };
          });
        const storedDamage = (draft.damagePhotos ?? []).map((p) => ({
          id: p.id,
          damageTempId: p.damageTempId,
          file: storedToFile(p),
        }));
        return {
          ...prev,
          standardPhotos: nextStandardPhotos,
          standardPhotoUrls: nextStandardUrls,
          additionalPhotos: [...prev.additionalPhotos, ...restoredAdditional],
          damages: attachRestoredPhotos(prev.damages, storedDamage, (f) => URL.createObjectURL(f)),
        };
      });

      // Evidence v2: after a refresh/reopen the in-memory ownership sets are
      // gone, so re-register every restored draft with the evidence store.
      // saveCapture dedupes by content hash — if a photo was already captured
      // (or even uploaded) this is a no-op; if not, it becomes durably queued.
      // Rebuilding the sets here keeps the submit-time skip logic correct so
      // a v2 photo is never double-staged through the legacy queue.
      if (await isFeatureEnabled("EVIDENCE_V2_ENABLED")) {
        if (cancelled) return;
        for (const stored of draft.standardPhotos) {
          try {
            const { stage, category } = parseLegacyType(stored.key);
            await captureEvidence(storedToFile(stored), {
              jobId,
              stage: stage ?? type,
              category: category ?? "additional",
              capturedBy: user?.id ?? null,
            });
            v2StandardKeys.current.add(stored.key);
          } catch { /* legacy stage-at-submit covers this key */ }
        }
        for (const p of draft.additionalPhotos) {
          try {
            const item = await captureEvidence(storedToFile(p), {
              jobId,
              stage: type,
              category: "additional",
              capturedBy: user?.id ?? null,
              metadata: p.label ? { label: p.label } : {},
            });
            v2AdditionalIds.current.set(p.tempId, item.localId);
          } catch { /* legacy stage-at-submit covers this photo */ }
        }
      }
    })();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- one-shot hydrate per (jobId, type); capture deps are stable
  }, [jobId, type]);

  // ─── AUTO-POPULATE: prefill driver/customer names ───
  useEffect(() => {
    if (!job) return;
    // Use the correct contact based on inspection type
    const contactName = type === "pickup"
      ? job.pickup_contact_name
      : job.delivery_contact_name;
    setFormState(prev => ({
      ...prev,
      customerName: prev.customerName || contactName || "",
      driverName: prev.driverName || job.resolvedDriverName || job.driver_name || "",
    }));
  }, [job, type]);

  // ─── PHASE 3: Set job status to in_progress on first data entry ───
  const statusMarked = useRef(false);
  const markInProgress = useCallback(async () => {
    if (statusMarked.current || !jobId || !job) return;
    statusMarked.current = true; // prevent double-fire regardless of outcome

    try {
      await claimJob(jobId, type, { isDriverOnly: driverGate.isDriverOnly, userId: user?.id });
    } catch {
      // Non-critical — status update is best-effort
    }
  }, [jobId, job, type, driverGate.isDriverOnly, user?.id]);

  const updateField = useCallback(
    (field: keyof InspectionFormState, value: string) => {
      setFormState((prev) => ({ ...prev, [field]: value }));
      markInProgress();
    },
    [markInProgress]
  );

  // Damage close-ups are persisted to IndexedDB the moment they are taken so
  // a camera kill / app close never loses them (they used to live only in
  // memory and came back from the JSON draft as an empty {} object).
  const persistDamagePhoto = (damageTempId: string, photo: { id: string; file: File }) => {
    markInProgress();
    if (jobId) void savePhotoDraftDamage(type, jobId, { id: photo.id, damageTempId, file: photo.file });
  };
  const forgetDamagePhoto = (photoId: string) => {
    if (jobId) void removePhotoDraftDamage(type, jobId, { photoIds: [photoId] });
  };

  const handlePhotoCapture = async (photoKey: string, file: File) => {
    // Detach from the OS-backed File reference immediately. On mobile Safari a
    // captured/picked File can be neutered after backgrounding — `.size` stays
    // cached (non-zero) while the bytes read as empty, surfacing later as a
    // "File is empty" upload failure. Copying into an ArrayBuffer-backed File
    // now (while the bytes are still readable) pins them in memory.
    //
    // It is also downscaled to the upload size now (prepareCapturedPhoto):
    // holding every photo at full camera resolution until submit is what
    // let Android run out of memory and close the app around the 6th photo.
    const safe = await prepareCapturedPhoto(file);
    const url = URL.createObjectURL(safe);
    const replacedUrl = formState.standardPhotoUrls[photoKey];
    setFormState((prev) => ({
      ...prev,
      standardPhotos: { ...prev.standardPhotos, [photoKey]: safe },
      standardPhotoUrls: { ...prev.standardPhotoUrls, [photoKey]: url },
    }));
    // A retake: free the previous preview's memory.
    if (replacedUrl && replacedUrl.startsWith("blob:")) URL.revokeObjectURL(replacedUrl);
    // Low-light check: tell the driver now, while still at the vehicle. Warns
    // only; the photo is kept and submit is never blocked.
    void measurePhotoBrightness(safe).then((mean) => {
      const dark = mean !== null && isTooDark(mean);
      setDarkPhotoKeys((prev) => {
        if (prev.has(photoKey) === dark) return prev;
        const next = new Set(prev);
        if (dark) next.add(photoKey);
        else next.delete(photoKey);
        return next;
      });
      if (dark) {
        toast({
          title: "That photo is very dark",
          description: "Turn on the flash or move into better light, then tap Retake.",
          variant: "destructive",
        });
      }
    });
    // Persist the File blob so the photo survives an exit/reopen of the
    // app. Best-effort — the in-memory File is still authoritative for
    // the current session.
    if (jobId) {
      void savePhotoDraftStandard(type, jobId, photoKey, safe);
    }
    // Evidence v2: durable save + background upload at capture time.
    // replaceCategory gives retake semantics (supersedes a prior non-uploaded
    // shot of the same category). On failure we fall back to the legacy
    // stage-at-submit pipeline for this key — evidence is never lost.
    if (evidenceV2 && jobId) {
      try {
        const { stage, category } = parseLegacyType(photoKey);
        await captureEvidence(safe, {
          jobId,
          stage: stage ?? type,
          category: category ?? "additional",
          externalJobNumber: job?.external_job_number ?? null,
          runId: ((job as { current_run_id?: string | null } | undefined)?.current_run_id ?? null),
          capturedBy: user?.id ?? null,
          replaceCategory: true,
        });
        v2StandardKeys.current.add(photoKey);
      } catch {
        v2StandardKeys.current.delete(photoKey);
      }
    }
  };

  // Downscale first (see handlePhotoCapture), then show the label modal with
  // the smaller copy.
  const pickAdditionalPhoto = (file: File) => {
    void prepareCapturedPhoto(file).then((prepared) => {
      setPendingPhotoFile(prepared);
      setPendingPhotoPreview(URL.createObjectURL(prepared));
      setShowPhotoLabelModal(true);
    });
  };

  const addAdditionalPhoto = async (file: File, label: string) => {
    // Detach from the OS-backed File reference immediately (see
    // handlePhotoCapture) so the bytes can't be neutered before upload.
    const buf = await file.arrayBuffer();
    const safe = new File([buf], file.name || "photo.jpg", {
      type: file.type || "image/jpeg",
    });
    const draft: AdditionalPhotoDraft = {
      tempId: Date.now().toString(),
      file: safe,
      label,
      previewUrl: URL.createObjectURL(safe),
    };
    setFormState((prev) => ({
      ...prev,
      additionalPhotos: [...prev.additionalPhotos, draft],
    }));
    if (jobId) {
      void savePhotoDraftAdditional(type, jobId, draft.tempId, safe, label);
    }
    // Evidence v2: durable save + background upload at capture time. Label
    // rides in metadata (extension point) and onto the bridge photos row.
    if (evidenceV2 && jobId) {
      try {
        const item = await captureEvidence(safe, {
          jobId,
          stage: type,
          category: "additional",
          externalJobNumber: job?.external_job_number ?? null,
          runId: ((job as { current_run_id?: string | null } | undefined)?.current_run_id ?? null),
          capturedBy: user?.id ?? null,
          metadata: label ? { label } : {},
        });
        v2AdditionalIds.current.set(draft.tempId, item.localId);
      } catch {
        /* legacy stage-at-submit covers this photo */
      }
    }
  };

  const removeAdditionalPhoto = (tempId: string) => {
    setFormState((prev) => ({
      ...prev,
      additionalPhotos: prev.additionalPhotos.filter(
        (p) => p.tempId !== tempId
      ),
    }));
    if (jobId) {
      void removePhotoDraftAdditional(type, jobId, tempId);
    }
    // Evidence v2: drop the queued item too (only if it never reached the
    // server — uploaded evidence is append-only and is never deleted here).
    const localId = v2AdditionalIds.current.get(tempId);
    if (localId) {
      v2AdditionalIds.current.delete(tempId);
      void removeIfNotUploaded(localId);
    }
  };

  // ───────────────── SIGNATURE HELPERS (using SignaturePad refs) ─────────────────

  const clearDriverSignature = useCallback(() => {
    clearSignerDraft(driverSignatureKey);
    setDriverSignature(null);
    setDriverSigFile(null);
  }, [driverSignatureKey]);

  const clearCustomerSignature = useCallback(() => {
    clearSignerDraft(customerSignatureKey);
    setCustomerSignature(null);
    setCustomerSigFile(null);
  }, [customerSignatureKey]);


  // tryUploadPhoto removed — all photos now go through background queue

  // ───────────────── PER-STEP VALIDATION ─────────────────

  const validateStep = (step: number): string[] =>
    validateInspectionStep(type, step, { formState, driverSigned, customerSigned, savedPhotos: saved?.keys, savedDamageCount });

  const validateBeforeSubmit = (): string[] =>
    validateBeforeSubmitPure(type, { formState, driverSigned, customerSigned, savedPhotos: saved?.keys, savedDamageCount });

  // Hard single-flight mutex. React state updates are async and can be
  // outraced by a second tap before re-render. This ref blocks reentry the
  // moment the first invocation begins, no matter the render cycle.
  const submitInFlight = useRef(false);

  const handleFinalSubmit = async () => {
    if (!jobId) return;
    if (submitInFlight.current) return;
    submitInFlight.current = true;

    const missing = validateBeforeSubmit();
    if (missing.length > 0) {
      toast({
        title: "Please complete the required fields",
        description: missing.join(", "),
        variant: "destructive",
      });
      submitInFlight.current = false;
      return;
    }

    setSubmitting(true);
    setSubmitStorageFailure(null);

    try {
      const returnIfAlreadySubmitted = async () => {
        // ── 0) Server-safe idempotency pre-check ──
        // If the inspection of this type is already committed for the
        // CURRENT run (not a prior reopened run), short-circuit. This
        // protects against duplicate submits across refreshes / multiple
        // tabs / device-resume races that the in-memory mutex can't see.
        try {
          const fresh = await api.getJob(jobId);
          const alreadySubmitted =
            (type === "pickup" && fresh.has_pickup_inspection === true) ||
            (type === "delivery" && fresh.has_delivery_inspection === true);
          if (alreadySubmitted && !isReopenedInspection(type, fresh.status)) {
            toast({
              title: `${type === "pickup" ? "Pickup" : "Delivery"} already submitted.`,
              description: "Returning you to the job.",
            });
            if (dk) clearDraft(dk);
            if (jobId) { void clearPhotoDraft(type, jobId); clearSignatureDrafts(type, jobId); }
            try { sessionStorage.removeItem(sessionKey); } catch { /* ignore */ }
            setSubmitting(false);
            submitInFlight.current = false;
            // replace: true — the draft is gone, so this route shouldn't stay
            // on the back stack (back would otherwise reopen a blank form).
            navigate(`/jobs/${jobId}${window.location.search}`, { replace: true });
            return true;
          }
        } catch {
          // Pre-check is a defence-in-depth optimisation. If it fails
          // (offline / RLS edge), fall through — the server RPC will
          // still raise INSPECTION_ALREADY_SUBMITTED for blocking statuses.
        }
        return false;
      };
      if (await returnIfAlreadySubmitted()) return;
      const prepareSignatures = async () => {
        // ── 1) Capture signature File objects (no upload yet) ──
        // We always capture the Files first so that if we end up enqueuing
        // for offline submit, the raw signature blobs can be persisted to
        // IndexedDB and uploaded later by the queue drainer.

        const driverFile = driverSigFile ?? (driverSignature ? await signatureToFile(driverSignature, "driver.png") : null);
        const customerFile = customerSigFile ?? (customerSignature ? await signatureToFile(customerSignature, "customer.png") : null);

        const startedOffline = typeof navigator !== "undefined" && navigator.onLine === false;
        const { driverSigUrl, customerSigUrl, needsRetry } = await uploadInspectionSignatures(
          jobId!, type, driverFile, customerFile, startedOffline,
        );
        return { driverFile, customerFile, driverSigUrl, customerSigUrl, needsRetry };
      };
      const { driverFile, customerFile, driverSigUrl, customerSigUrl, needsRetry } = await prepareSignatures();

      // ── 2) Build damage items payload ──
      const damageItemsPayload = buildDamageItemsPayload(formState.damages);

      // ── 3) PRE-FLIGHT: stage ALL photos to IndexedDB BEFORE submitting the
      //     inspection. Items are written in state="staged" so the upload
      //     worker cannot pick them up until we promote them after the RPC
      //     and linkage patch both succeed. If any stage write fails, we
      //     discard the entire session and abort — no orphan evidence and
      //     no committed inspection without photos.
      const photoTypes = PHOTO_TYPES_BY_INSPECTION[type];
      type QueuedHandle = {
        id: string;
        kind: "damage" | "standard" | "additional";
        index: number;
        clientPhotoId: string;
        clientDamageId?: string;
      };
      const queued: QueuedHandle[] = [];
      const submissionSessionId = globalThis.crypto.randomUUID?.() ??
        `sess-${Date.now()}-${globalThis.crypto.getRandomValues(new Uint32Array(4)).join("-")}`;

      const failPreflight = (err: unknown, queuedSoFar: number) => {
        const failure = logStorageSubmitFailure(err, {
          jobId: jobId!,
          inspectionType: type,
          queuedSoFar,
          submissionSessionId,
          phase: "stage",
          attempt: retryingStaging ? "retry" : "initial",
        });
        // Single canonical surface: render the StorageFailureCard.
        // Intentionally NO destructive toast here — the card already
        // states the failure, and a duplicate toast was the source of
        // the "two reds" issue on mobile.
        setSubmitStorageFailure(failure);
        // Refresh the persistent health probe so the submit button
        // stays disabled until storage is genuinely healthy again.
        probeLocalStorageHealth().then(setStorageHealth).catch(() => {});
      };

      const newClientId = () =>
        (typeof crypto !== "undefined" && "randomUUID" in crypto)
          ? crypto.randomUUID()
          : `cid-${Date.now()}-${Math.random().toString(36).slice(2)}`;
      // One id per damage, positionally aligned with the RPC's damageItemIds.
      // Index-aligned with damage_items (one entry per damage, photo or not).
      const damageClientIdOrderAll: string[] = damageClientIds(formState.damages.length, submissionSessionId);
      const damageClientId = (i: number) => damageClientIdOrderAll[i];

      const stageInspectionPhotos = async () => {
        try {
          const checkStorageBudget = async () => {
            // ── PRE-FLIGHT QUOTA ESTIMATE ───────────────────────────────
            // If the device reports too little free storage to hold the
            // photos we're about to stage, fail up-front with a clear
            // "device full" card instead of failing partway through the
            // loop. Budget ~3 MB per photo (post-compression headroom).
            try {
              const damageCount = formState.damages.reduce((n, d) => n + damagePhotoFiles(d).length, 0);
              const stdCount = PHOTO_TYPES_BY_INSPECTION[type].filter(
                (pt) => !!formState.standardPhotos[pt.key],
              ).length;
              const totalPhotos = damageCount + stdCount;
              if (
                totalPhotos > 0 &&
                typeof navigator !== "undefined" &&
                navigator.storage &&
                typeof navigator.storage.estimate === "function"
              ) {
                const est = await navigator.storage.estimate();
                const free = (est.quota ?? 0) - (est.usage ?? 0);
                const budget = totalPhotos * 3 * 1024 * 1024;
                if (est.quota && free < budget) {
                  const err = new Error(
                    `Device storage is full (free ${Math.round(
                      free / 1024 / 1024,
                    )} MB, need ~${Math.round(budget / 1024 / 1024)} MB)`,
                  );
                  (err as any).name = "QuotaExceededError";
                  failPreflight(err, 0);
                  return false;
                }
              }
            } catch {
              // Estimate is best-effort. If it throws, fall through to the
              // staging loop and let real errors surface there.
            }
            return true;
          };
          if (!(await checkStorageBudget())) return false;

          const queueRunId: string | null = (job as any)?.current_run_id ?? null;


          const stageDamagePhotos = async () => {
            // Damage photos — every close-up of a damage shares that damage's
            // clientDamageId, so several photos link to one damage_items row.
            for (let i = 0; i < formState.damages.length; i++) {
              const clientDamageId = damageClientId(i);
              for (const file of damagePhotoFiles(formState.damages[i])) {
                const clientPhotoId = newClientId();
                const item = await stagePendingUpload(file, {
                  submissionSessionId,
                  clientPhotoId,
                  clientDamageId,
                  jobId,
                  inspectionType: type,
                  photoType: "damage_close_up",
                  label: null,
                  runId: queueRunId,
                });
                queued.push({ id: item.id, kind: "damage", index: i, clientPhotoId, clientDamageId });
              }
            }
          };
          await stageDamagePhotos();
          // Standard photos
          for (const pt of photoTypes) {
            const file = formState.standardPhotos[pt.key];
            if (!file) continue;
            // Evidence v2 owns this photo (durably saved + uploading since
            // capture time) — never double-stage it through the legacy queue.
            if (v2StandardKeys.current.has(pt.key)) continue;
            const clientPhotoId = newClientId();
            const item = await stagePendingUpload(file, {
              submissionSessionId,
              clientPhotoId,
              jobId,
              inspectionType: type,
              photoType: pt.key,
              label: null,
              runId: queueRunId,
            });
            queued.push({ id: item.id, kind: "standard", index: 0, clientPhotoId });
          }
          // Additional photos
          for (let i = 0; i < formState.additionalPhotos.length; i++) {
            const ap = formState.additionalPhotos[i];
            // Evidence v2 owns this photo — skip legacy staging (see above).
            if (v2AdditionalIds.current.has(ap.tempId)) continue;
            const photoKey = type === "pickup" ? "pickup_other" : "delivery_other";
            const clientPhotoId = newClientId();
            const item = await stagePendingUpload(ap.file, {
              submissionSessionId,
              clientPhotoId,
              jobId,
              inspectionType: type,
              photoType: photoKey,
              label: ap.label,
              runId: queueRunId,
            });
            queued.push({ id: item.id, kind: "additional", index: i, clientPhotoId });
          }
        } catch (err) {
          // Hard rollback of the entire session — no survivors.
          try { await discardSubmissionSession(submissionSessionId); } catch { /* best-effort */ }
          failPreflight(err, queued.length);
          setSubmitting(false);
          return false;
        }
        return true;
      };
      if (!(await stageInspectionPhotos())) return;

      // ── 4) Build the RPC payload (used by both online RPC and the offline queue) ──
      const inspPayload = buildInspectionPayload(type, formState, {
        driverSignatureUrl: driverSigUrl,
        customerSignatureUrl: customerSigUrl,
      });

      if (savedDamageCount) inspPayload.damage_declaration = "recorded";

      // Helper to durably enqueue this submission for the offline queue
      // drainer. Photos remain in IndexedDB under the same
      // submissionSessionId — the drainer will promote them once the
      // RPC commits. Signature blobs are stored on the queue entry so
      // the drainer can upload them when connectivity returns.
      const enqueueAndExit = async (reason: "offline" | "network_drop") => {
        const damageClientIdOrder: string[] = damageClientIdOrderAll;

        const driverBlob: Blob | null =
          driverSigUrl ? null : (driverFile ?? null);
        const customerBlob: Blob | null =
          customerSigUrl ? null : (customerFile ?? null);

        await enqueueSubmission({
          submissionSessionId,
          jobId: jobId!,
          jobNumber: job?.external_job_number ?? null,
          vehicleReg: job?.vehicle_reg ?? null,
          inspectionType: type,
          runId: ((job as any)?.current_run_id ?? null) as string | null,
          inspectionPayload: inspPayload as any,
          damageItems: damageItemsPayload as any,
          driverSignatureBlob: driverBlob,
          customerSignatureBlob: customerBlob,
          driverSignatureUrl: driverSigUrl,
          customerSignatureUrl: customerSigUrl,
          damageClientIdOrder,
        });

        if (dk) clearDraft(dk);
        if (jobId) { void clearPhotoDraft(type, jobId); clearSignatureDrafts(type, jobId); }
        try { sessionStorage.removeItem(sessionKey); } catch { /* ignore */ }
        // The enqueue above IS the durable save — only now is the overlay
        // allowed to appear. Its onDone runs the replace-navigation (draft
        // is gone; don't leave a blank form on the back stack).
        setSuccessMoment({
          variant: "saved-offline",
          dest: `/jobs/${jobId}${window.location.search}`,
        });
      };

      const submitOrQueue = async () => {
        // Never submit names without their signatures, even after a quick reconnect.
        const offlineNow = typeof navigator !== "undefined" && navigator.onLine === false;
        if (offlineNow || needsRetry) {
          await enqueueAndExit(offlineNow ? "offline" : "network_drop");
          return;
        }

        // ── 4b) Submit inspection metadata atomically (RPC writes 1 transaction) ──
        let submitResultTyped: { inspectionId: string; damageItemIds: string[]; submissionSessionId?: string | null };
        // An admin submitting for a driver claims the job now, not while typing.
        if (!driverGate.isDriverOnly) {
          await claimJob(jobId, type, { isDriverOnly: false, submitting: true }).catch(() => {});
        }
        try {
          const submitResult = await submitMutation.mutateAsync({
            jobId,
            type,
            inspectionPayload: inspPayload as any,
            damageItems: damageItemsPayload as any,
            submissionSessionId,
          });
          submitResultTyped = submitResult as typeof submitResultTyped;
        } catch (rpcErr) {
          // Network drop during the RPC → enqueue and return. The RPC is
          // idempotent on submission_session_id, so even if the server
          // *did* commit before the response was lost, the drain replay
          // will return the existing inspection id and we'll promote
          // photos correctly.
          if (isNetworkError(rpcErr)) {
            await enqueueAndExit("network_drop");
            return;
          }
          const retainFailedSubmission = async () => {
            // Non-network failure (RLS, validation, INSPECTION_ALREADY_SUBMITTED,
            // missing org_id, type-check, etc.).
            //
            // SAFETY: we MUST NOT discard the staged evidence here. The driver
            // has already completed the inspection — throwing it away because
            // the server rejected the payload would force them to redo the
            // entire walk-around. Instead we enqueue the submission with the
            // exact error attached, then mark it `failed_needs_attention` so
            // the auto-drainer leaves it alone and the driver can manually
            // retry from Pending Uploads after the underlying issue is fixed.
            const errorMessage =
              rpcErr instanceof Error ? rpcErr.message : String(rpcErr);

            logStorageSubmitFailure(rpcErr, {
              jobId: jobId!,
              inspectionType: type,
              queuedSoFar: queued.length,
              submissionSessionId,
              phase: "submit_rpc",
            });

            try {
              const damageClientIdOrder: string[] = damageClientIdOrderAll;

              const driverBlob: Blob | null =
                driverSigUrl ? null : (driverFile ?? null);
              const customerBlob: Blob | null =
                customerSigUrl ? null : (customerFile ?? null);

              const queuedEntry = await enqueueSubmission({
                submissionSessionId,
                jobId: jobId!,
                jobNumber: job?.external_job_number ?? null,
                vehicleReg: job?.vehicle_reg ?? null,
                inspectionType: type,
                runId: ((job as any)?.current_run_id ?? null) as string | null,
                inspectionPayload: inspPayload as any,
                damageItems: damageItemsPayload as any,
                driverSignatureBlob: driverBlob,
                customerSignatureBlob: customerBlob,
                driverSignatureUrl: driverSigUrl,
                customerSignatureUrl: customerSigUrl,
                damageClientIdOrder,
              });

              // Immediately mark as needs-attention so the auto-drainer
              // doesn't pick it up and burn retries on a deterministic
              // failure. The driver retries manually from Pending Uploads.
              await markSubmissionNeedsAttention(queuedEntry.id, errorMessage);
            } catch (queueErr) {
              // If even the local IDB enqueue fails we have nowhere to
              // park the evidence — surface the original RPC error AND
              // the queue write error and leave staged photos in place
              // (do NOT discard) so a later session can still attempt to
              // recover them.
              const queueMsg =
                queueErr instanceof Error ? queueErr.message : String(queueErr);
              toast({
                title: "Submission failed and could not be saved offline.",
                description: `${errorMessage} (queue: ${queueMsg}). Your photos are still saved on this device — please try again before clearing the app.`,
                variant: "destructive",
              });
              hapticError();
              setSubmitting(false);
              return;
            }

            const jobRef = job?.external_job_number?.trim() || "ref pending";
            toast({
              title: `Submission failed for job ${jobRef}.`,
              description:
                `${errorMessage} — your inspection and photos are saved. Open Pending Uploads to retry once the issue is fixed.`,
              variant: "destructive",
            });
            hapticError();
            if (dk) clearDraft(dk);
            if (jobId) { void clearPhotoDraft(type, jobId); clearSignatureDrafts(type, jobId); }
            try { sessionStorage.removeItem(sessionKey); } catch { /* ignore */ }
            // replace: true — draft is gone; don't leave a blank form on the
            // back stack.
            navigate(`/jobs/${jobId}${window.location.search}`, { replace: true });
            return;
          };
          await retainFailedSubmission();
          return;
        }

        const inspectionId: string | null = submitResultTyped?.inspectionId ?? null;
        const damageItemIds: string[] = submitResultTyped?.damageItemIds ?? [];
        return { inspectionId, damageItemIds };
      };
      const submitted = await submitOrQueue();
      if (!submitted) return;
      const { inspectionId, damageItemIds } = submitted;

      const linkInspectionEvidence = async () => {
        // ── 4b) HARD-REQUIRED linkage patch + promote staged → ready.
        //     If either step fails we invoke the server-side rollback RPC so
        //     no committed-but-unlinked inspection survives. We distinguish
        //     between rollback-success and rollback-failure: the user must
        //     never be told "safely reverted" if the rollback itself failed.
        try {
          if (!inspectionId) throw new Error("Submit RPC returned no inspectionId");
          const damageIdMap: Record<string, string> = {};
          for (const q of queued) {
            if (q.kind === "damage" && q.clientDamageId) {
              const serverId = damageItemIds[q.index];
              if (serverId) damageIdMap[q.clientDamageId] = serverId;
            }
          }
          const promoted = await promoteSubmissionSession(submissionSessionId, {
            inspectionId,
            damageIdMap,
          });
          if (promoted.promoted !== queued.length) {
            // Log the mismatch for monitoring but do NOT auto-rollback — a
            // transient IDB read race can cause a count discrepancy without
            // any real data loss. Photos are staged and will upload; the
            // inspection row is committed. Auto-rollback here would archive
            // a legitimately completed inspection.
            void logClientEvent("linkage_promote_mismatch", "warn", {
              jobId,
              source: "storage",
              type: "upload",
              context: {
                submissionSessionId,
                promoted: promoted.promoted,
                queued: queued.length,
              },
            });
            toast({
              title: "Some photos may need manual retry.",
              description: "Your inspection was submitted. Check Pending Uploads if any photos are missing.",
            });
          }
        } catch (patchErr) {
          const recoverLinkageFailure = async () => {
            // Always discard local staged items first — they must never upload.
            try { await discardSubmissionSession(submissionSessionId); } catch { /* ignore */ }

            logStorageSubmitFailure(patchErr, {
              jobId: jobId!,
              inspectionType: type,
              queuedSoFar: queued.length,
              submissionSessionId,
              phase: "linkage_patch",
            });

            // Compensating rollback: archive the just-committed inspection +
            // damage rows. We MUST distinguish success from failure so the
            // user message stays honest.
            let rollbackOk = false;
            try {
              await api.rollbackInspectionSubmission(
                jobId,
                submissionSessionId,
                "client_linkage_patch_failed",
              );
              rollbackOk = true;
            } catch (rbErr) {
              logStorageSubmitFailure(rbErr, {
                jobId: jobId!,
                inspectionType: type,
                queuedSoFar: queued.length,
                submissionSessionId,
                phase: "rollback_rpc",
              });
            }

            if (rollbackOk) {
              toast({
                title: "Submission was safely reverted.",
                description:
                  "Evidence linkage failed after submit. The inspection has been rolled back so nothing was committed without proof. Please try again.",
                variant: "destructive",
              });
            } else {
              toast({
                title: "Automatic recovery failed.",
                description:
                  "The inspection submitted but its evidence could not be linked, and automatic rollback also failed. Please contact admin support before retrying.",
                variant: "destructive",
              });
            }
            hapticError();
            setSubmitting(false);
          };
          await recoverLinkageFailure();
          return false;
        }
        return true;
      };
      if (!(await linkInspectionEvidence())) return;

      const finishSubmission = () => {
        const pendingCount = queued.length;
        if (pendingCount > 0) {
          toast({
            title: `${pendingCount} photo${pendingCount > 1 ? "s" : ""} queued for upload`,
            description: "They'll upload automatically in the background.",
            variant: "info",
          });
        }

        // ── 5) Immediately trigger background retry (best-effort) ──
        import("@/lib/retryOrchestrator")
          .then((m) => m.triggerRetry("manual"))
          .catch(() => {});

        // Delivery submitted = a POD is now waiting for review. Tell the
        // org's admins (best-effort; can't fail the submission).
        if (type === "delivery" && jobId) notifyPodSubmitted(jobId);

        if (dk) clearDraft(dk);
        if (jobId) { void clearPhotoDraft(type, jobId); clearSignatureDrafts(type, jobId); }
        try { sessionStorage.removeItem(sessionKey); } catch { /* ignore */ }
        // Submit committed + evidence linked — show the completion moment
        // (delivery completion = the job is done). Its onDone runs the
        // replace-navigation: back should return to wherever the driver was
        // before this form, not reopen a blank pickup/delivery form. The
        // success haptic fires inside SuccessMoment.
        setSuccessMoment({
          variant: type === "delivery" ? "delivery-completed" : "completed",
          dest: `/jobs/${jobId}${window.location.search}`,
        });
      };
      finishSubmission();
    } catch {
      const label = type === "pickup" ? "Pickup" : "Delivery";
      toast({
        title: `${label} submission failed.`,
        description: "Nothing was lost — please try again.",
        variant: "destructive",
      });
      hapticError();
    } finally {
      setSubmitting(false);
      setRetryingStaging(false);
      submitInFlight.current = false;
    }
  };

  /**
   * Re-attempt the staged local save after a "Photos could not be saved
   * on this device" failure. We re-invoke the same submit pipeline,
   * which begins with the staging loop. Form state, signatures, damage
   * entries, and captured photos are all kept in React state and are
   * not affected — only the IndexedDB stage step is re-run.
   *
   * If staging now succeeds, the pipeline continues to the RPC and
   * promote, and `submitStorageFailure` is cleared on the success path
   * (see clear-on-entry inside handleFinalSubmit). If it fails again,
   * a fresh classified failure replaces the previous one and the
   * StorageFailureCard updates in place.
   */
  const handleRetryStaging = useCallback(() => {
    if (retryingStaging || submitting) return;
    setRetryingStaging(true);
    // handleFinalSubmit already clears submitStorageFailure at entry,
    // re-runs staging, and on a fresh failure re-populates it via
    // failPreflight. The finally block above resets retryingStaging.
    void handleFinalSubmit();
  }, [retryingStaging, submitting]); // eslint-disable-line react-hooks/exhaustive-deps

  // Only show full-screen spinner on initial load (no cached data).
  // On rotation remounts, staleTime keeps the cached data so we skip the spinner.
  if (jobLoading && !job) {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }

  // UI-002: useJob's query throws for an invalid/inaccessible job id rather
  // than resolving to null (Supabase .single() with 0 matching rows). Every
  // field below is read via `job?.`, so without this check the driver would
  // sail through the entire multi-step flow — odometer, checklist, damage
  // capture with photos, signatures — against a job that doesn't exist or
  // isn't theirs, discovering the problem only at the final submit. Fail
  // fast instead, before any evidence is captured.
  // A failed load or refresh is not that: it offers a retry, and never interrupts
  // an inspection already under way.
  const gone = !jobId || isJobGone(jobError);
  if (!job && !gone) {
    return (
      <div className="min-h-screen bg-background">
        <AppHeader title={type === "pickup" ? "Pickup" : "Delivery"} showBack onBack={() => navigate("/jobs")} />
        <ListLoadError noun={online ? "this job" : "job"} online={online} onRetry={refetchJob} />
      </div>
    );
  }
  if (!job || gone) {
    return (
      <div className="min-h-screen bg-background">
        <AppHeader title={type === "pickup" ? "Pickup" : "Delivery"} showBack onBack={() => navigate("/jobs")} />
        <div className="p-4 flex flex-col items-center text-center gap-3 py-16">
          <AlertTriangle className="w-10 h-10 text-muted-foreground" />
          <p className="text-sm font-medium text-foreground">Job not found</p>
          <p className="text-[13px] text-muted-foreground max-w-xs">
            This job doesn't exist or you don't have access to it.
          </p>
          <Button variant="outline" className="min-h-[44px] rounded-lg mt-2" onClick={() => navigate("/jobs")}>
            Back to Jobs
          </Button>
        </div>
      </div>
    );
  }

  // Direct navigation must not reopen inspection capture after the office has
  // confirmed an Abort. This applies to admins too; the submit RPC also locks it.
  if (job.status === JOB_STATUS.ABORTED) {
    return (
      <div className="min-h-screen bg-background">
        <AppHeader title="Inspection unavailable" showBack onBack={() => navigate(`/jobs/${jobId}`)} />
        <div className="p-4 flex flex-col items-center text-center gap-3 py-16">
          <AlertTriangle className="w-10 h-10 text-muted-foreground" />
          <p className="text-sm font-medium text-foreground">Collection aborted</p>
          <p className="text-[13px] text-muted-foreground max-w-xs">
            This job is closed. Pickup and delivery inspections cannot be started or submitted.
          </p>
          <Button variant="outline" className="min-h-[44px] rounded-lg mt-2" onClick={() => navigate(`/jobs/${jobId}`)}>
            Back to Job
          </Button>
        </div>
      </div>
    );
  }

  // WORKFLOW-003: nothing previously checked that the current driver is the
  // job's *assigned* driver before allowing inspection actions — confirmed
  // server-side too (submit_inspection reads driver_id only to check for a
  // *different* active job lock, never to authorise the caller). Any active
  // driver in the org could open any other driver's job and submit a full
  // inspection against it. This is a client-side fail-fast mirror of the
  // server-side check added in the same fix (see
  // supabase/migrations/*_submit_inspection_assigned_driver_only.sql) — admins
  // are unaffected (useDriverGate reports isDriverOnly: false for them).
  if (driverGate.isDriverOnly && driverGate.status === "loading") {
    return (
      <div className="min-h-screen bg-background flex items-center justify-center">
        <Loader2 className="h-8 w-8 animate-spin text-primary" />
      </div>
    );
  }
  if (driverGate.isDriverOnly && job.driver_id !== driverGate.driverProfileId) {
    return (
      <div className="min-h-screen bg-background">
        <AppHeader title={type === "pickup" ? "Pickup" : "Delivery"} showBack onBack={() => navigate("/jobs")} />
        <div className="p-4 flex flex-col items-center text-center gap-3 py-16">
          <AlertTriangle className="w-10 h-10 text-muted-foreground" />
          <p className="text-sm font-medium text-foreground">Not your job</p>
          <p className="text-[13px] text-muted-foreground max-w-xs">
            This job isn't assigned to you. Contact your admin if you believe this is a mistake.
          </p>
          <Button variant="outline" className="min-h-[44px] rounded-lg mt-2" onClick={() => navigate("/jobs")}>
            Back to Jobs
          </Button>
        </div>
      </div>
    );
  }

  // WORKFLOW-004: derivePrimaryCta (JobDetail.tsx) always routes to "Start
  // Pickup" while has_pickup_inspection is false, so "Start Delivery" is
  // unreachable through any UI affordance — but nothing stops a driver
  // navigating straight to /inspection/:jobId/delivery (the same bypass
  // vector as WORKFLOW-003) for a job that was never picked up. Mirrors the
  // server-side check added in the same fix (see
  // supabase/migrations/*_delivery_requires_pickup_complete.sql); admins may
  // still force a delivery-only completion.
  if (driverGate.isDriverOnly && type === "delivery" && !job.has_pickup_inspection) {
    return (
      <div className="min-h-screen bg-background">
        <AppHeader title="Delivery" showBack onBack={() => navigate(`/jobs/${jobId}${window.location.search}`)} />
        <div className="p-4 flex flex-col items-center text-center gap-3 py-16">
          <AlertTriangle className="w-10 h-10 text-muted-foreground" />
          <p className="text-sm font-medium text-foreground">Pickup not complete</p>
          <p className="text-[13px] text-muted-foreground max-w-xs">
            Complete the pickup inspection before starting delivery.
          </p>
          <Button
            variant="outline"
            className="min-h-[44px] rounded-lg mt-2"
            onClick={() => navigate(`/inspection/${jobId}/pickup${window.location.search}`)}
          >
            Start Pickup
          </Button>
        </div>
      </div>
    );
  }

  // Determine which step is the signature step
  const signatureStepNumber = getSignatureStepNumber(type);

  const nextStep = async () => {
    if (currentStep >= totalSteps || capturing) return;
    const missing = validateStep(currentStep);
    if (missing.length > 0) {
      toast({
        title: "Please complete the required fields",
        description: missing.join(", "),
        variant: "destructive",
      });
      return;
    }

    // Eagerly capture confirmed signature files before review.
    if (currentStep === signatureStepNumber) {
      setCapturing(true);
      try {
        if (driverSignature) {
          const file = await signatureToFile(driverSignature, "driver.png");
          setDriverSigFile(file);
        }
        if (customerSignature) {
          const file = await signatureToFile(customerSignature, "customer.png");
          setCustomerSigFile(file);
        }
      } catch (e) {
        console.error("Signature capture failed:", e);
        toast({ title: "Could not capture signatures. Please try again.", variant: "destructive" });
        setCapturing(false);
        return;
      }
      setCapturing(false);
    }

    setCurrentStep((s) => s + 1);
  };
  const prevStep = () => {
    if (currentStep > 1) setCurrentStep((s) => s - 1);
  };

  // ───────────────── STEP CONTENT (inline JSX, NOT components) ─────────────────
  // These are plain functions that return JSX, called as renderX(), never <X />.
  // This prevents React from unmounting/remounting them on parent re-render,
  // which would destroy input focus (keyboard bug) and clear canvas (signature bug).

  const renderOdometerFuel = () => (
    <div className="space-y-4">
      <StepSection title="Odometer" description="Read the mileage from the dashboard.">
        <div>
          <Label htmlFor="odometer" className="text-sm font-medium">
            Odometer reading *
          </Label>
          <div className="relative mt-1">
            <Input
              id="odometer"
              type="number"
              inputMode="numeric"
              placeholder="Enter mileage"
              value={formState.odometer}
              onChange={(e) => updateField("odometer", e.target.value)}
              className="h-12 pr-14 text-lg font-semibold tabular-nums"
            />
            <span className="pointer-events-none absolute right-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">miles</span>
          </div>
        </div>
      </StepSection>
      {type === "pickup" && job && (isAdmin || isSuperAdmin) && <DriverMotBanner jobId={job.id} refreshKey={motRefresh} />}
      {type === "pickup" && job && <VehicleComplianceCard compact allowDetails={!!(isAdmin || isSuperAdmin)} autoCheck key={job.id + ":" + job.vehicle_reg} jobId={job.id} onResult={() => setMotRefresh(n => n + 1)} registration={job.vehicle_reg || ""} earliestDelivery={job.earliest_delivery_date} collectionMiles={formState.odometer} />}
      <StepSection title="Fuel / charge level *">
        <ChoiceChips
          label="Fuel level" hideLabel
          required
          idPrefix="fuel"
          columns={5}
          value={formState.fuelLevel}
          options={["Empty", "1/4", "1/2", "3/4", "Full"]}
          onChange={(v) => updateField("fuelLevel", v)}
        />
      </StepSection>
    </div>
  );

  const renderDamageStep = () => (
    <div className="space-y-4">
    <PhotoViewer title="Inspection photos — reference" photos={[
      ...PHOTO_TYPES_BY_INSPECTION[type].filter(p => formState.standardPhotoUrls[p.key]).map(p => ({ url: formState.standardPhotoUrls[p.key], label: p.label })),
      ...formState.additionalPhotos.map(p => ({ url: p.previewUrl, label: p.label })),
    ]} />
    <DamageInspector
      inspectionType={type}
      alreadyRecorded={savedDamageCount ? saved?.damages : undefined}
      damages={formState.damages}
      onDamagesChange={(updater) => {
        setFormState((prev) => ({ ...prev, damages: updater(prev.damages) }));
        markInProgress();
      }}
      bodyType={bodyTypeResolution}
      onChooseBodyType={(bt: BodyType) => updateField("bodyTypeOverride", bt)}
      noDamageConfirmed={formState.damageDeclaration === "none_found"}
      onNoDamageConfirmedChange={(v) => updateField("damageDeclaration", v ? "none_found" : "")}
      referenceDamages={type === "delivery" ? pickupReferenceDamages : undefined}
      captureAttr={captureAttr}
      onPhotoAdded={persistDamagePhoto}
      onPhotoRemoved={(_damageId, photo) => forgetDamagePhoto(photo.id)}
      onDamageDeleted={(d) => {
        // Keep the IndexedDB copies until the draft is cleared so Undo can
        // restore the record with its photos; they are dropped on submit/discard.
        void d;
      }}
    />
    </div>
  );

  const renderPhotosStep = () => {
    const photoTypes = PHOTO_TYPES_BY_INSPECTION[type];

    // Build list of captured photos for viewer
    const capturedPhotos = [
      ...photoTypes
        .filter(pt => formState.standardPhotoUrls[pt.key])
        .map(pt => ({ url: formState.standardPhotoUrls[pt.key], label: pt.label })),
      ...formState.additionalPhotos.map(ap => ({ url: ap.previewUrl, label: ap.label })),
    ];

    return (
      <div className="space-y-4">
        <div className="flex items-center justify-between gap-3">
          <p className="text-sm text-muted-foreground">
            Clear photos at {type === "pickup" ? "collection" : "delivery"} protect you and the customer.
          </p>
          <span className="shrink-0 rounded-full bg-muted px-2.5 py-1 text-xs font-semibold tabular-nums" aria-live="polite">
            {photoTypes.filter((pt) => formState.standardPhotoUrls[pt.key] || saved?.keys.has(pt.key)).length} of {photoTypes.length}
          </span>
        </div>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {photoTypes.map((pt) => (
            <div key={pt.key} className="space-y-1.5">
              <p className="flex items-center gap-1 text-sm font-medium">
                {formState.standardPhotoUrls[pt.key] && <CheckCircle2 className="h-4 w-4 text-success" aria-label="Captured" />}
                {pt.label}
                {saved?.keys.has(pt.key) && <span className="text-success">Saved</span>}
              </p>
              {formState.standardPhotoUrls[pt.key] ? (
                <div className="relative">
                  <img
                    src={formState.standardPhotoUrls[pt.key]}
                    alt={pt.label}
                    className="aspect-[4/3] w-full rounded-xl border object-cover"
                  />
                  {darkPhotoKeys.has(pt.key) && (
                    <span
                      role="status"
                      className="absolute inset-x-0 bottom-0 rounded-b bg-warning px-1 py-0.5 text-center text-[11px] font-semibold text-warning-foreground"
                    >
                      Too dark — retake
                    </span>
                  )}
                </div>
              ) : (
                <label
                  htmlFor={`photo-${pt.key}`}
                  className="flex aspect-[4/3] w-full cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border-2 border-dashed text-muted-foreground hover:border-primary hover:text-primary"
                >
                  <Camera className="h-6 w-6" />
                  <span className="text-xs font-medium">Tap to capture</span>
                </label>
              )}
              <input
                type="file"
                accept="image/*"
                capture={captureAttr}
                className="hidden"
                id={`photo-${pt.key}`}
                onClick={interceptCamera(pt.label, (f) => void handlePhotoCapture(pt.key, f))}
                onChange={(e) => {
                  const f = e.target.files?.[0];
                  if (f) handlePhotoCapture(pt.key, f);
                }}
              />
              <Label htmlFor={`photo-${pt.key}`} className="cursor-pointer">
                <Button variant="outline" size="sm" className="h-10 w-full gap-1.5 rounded-xl" asChild>
                  <span>
                    <Camera className="h-4 w-4" />
                    {formState.standardPhotoUrls[pt.key] ? "Retake" : "Capture"}
                  </span>
                </Button>
              </Label>
            </div>
          ))}
        </div>

        {/* Additional labelled photos */}
        <div className="space-y-3 rounded-2xl border bg-card p-4">
          <div>
            <h3 className="text-base font-semibold leading-tight">Additional photos</h3>
            <p className="text-[13px] text-muted-foreground">Anything else worth recording, with a label.</p>
          </div>
          {formState.additionalPhotos.map((ap) => (
            <div
              key={ap.tempId}
              className="flex items-center gap-3 rounded-xl bg-muted p-2"
            >
              <img
                src={ap.previewUrl}
                alt={ap.label}
                className="h-12 w-12 rounded-lg object-cover"
              />
              <span className="text-sm flex-1">
                {ap.label || "Unlabelled"}
              </span>
              <Button
                variant="ghost"
                size="sm"
                className="h-10 w-10"
                aria-label={`Remove ${ap.label || "photo"}`}
                onClick={() => removeAdditionalPhoto(ap.tempId)}
              >
                <Trash2 className="h-4 w-4" />
              </Button>
            </div>
          ))}
          <div className="flex gap-2">
            <input
              type="file"
              accept="image/*"
              capture={captureAttr}
              className="hidden"
              id="additional-photo-input"
              onClick={interceptCamera("Additional photo", pickAdditionalPhoto)}
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = "";
                if (f) pickAdditionalPhoto(f);
              }}
            />
            <Label htmlFor="additional-photo-input" className="cursor-pointer w-full">
              <Button variant="outline" size="sm" className="h-11 w-full gap-1.5 rounded-xl" asChild>
                <span>
                  <Plus className="h-4 w-4" /> Add photo
                </span>
              </Button>
            </Label>
          </div>
        </div>

        {/* Photo Gallery Viewer for captured photos */}
        {capturedPhotos.length > 0 && (
          <div className="pt-4 border-t">
            <PhotoViewer
              title={`${type === "pickup" ? "Collection" : "Delivery"} Photos`}
              photos={capturedPhotos}
            />
          </div>
        )}
      </div>
    );
  };

  const renderSignaturesStep = () => (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Both signatures are required to complete the {type === "pickup" ? "pickup" : "delivery"}.
      </p>
      <SignerCard
        icon={<UserRound className="h-5 w-5" />}
        title="Driver"
        description={`The person carrying out the ${type === "pickup" ? "pickup" : "delivery"}`}
        signed={driverSigned}
        onClear={clearDriverSignature}
      >
        <div>
          <Label htmlFor="sig-driver-name" className="text-sm font-medium">Driver name *</Label>
          <Input
            id="sig-driver-name"
            value={formState.driverName}
            onChange={(e) => updateField("driverName", e.target.value)}
            placeholder="Driver full name"
            autoComplete="name"
            className="mt-1 h-11 text-base"
          />
        </div>
        <FullScreenSignature
          key={driverSignatureKey}
          signer="Driver"
          name={formState.driverName}
          value={driverSignature}
          persistKey={driverSignatureKey}
          onConfirm={data => { setDriverSignature(data); setDriverSigFile(null); }}
        />
      </SignerCard>

      <div className="flex items-center gap-3 rounded-2xl bg-[hsl(var(--app-header))] p-4 text-white" role="note">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/10">
          <Smartphone className="h-5 w-5" />
        </span>
        <p className="text-[15px] font-semibold leading-snug">
          Please pass the device to the customer for their signature.
        </p>
      </div>

      <SignerCard
        icon={<Users className="h-5 w-5" />}
        title="Customer"
        description={type === "pickup" ? "The person releasing the vehicle" : "The person receiving the vehicle"}
        signed={customerSigned}
        onClear={clearCustomerSignature}
      >
        <div>
          <Label htmlFor="sig-customer-name" className="text-sm font-medium">Customer name *</Label>
          <Input
            id="sig-customer-name"
            value={formState.customerName}
            onChange={(e) => updateField("customerName", e.target.value)}
            placeholder="Customer full name"
            className="mt-1 h-11 text-base"
          />
        </div>
        <FullScreenSignature
          key={customerSignatureKey}
          signer="Customer"
          name={formState.customerName}
          value={customerSignature}
          persistKey={customerSignatureKey}
          onConfirm={data => { setCustomerSignature(data); setCustomerSigFile(null); }}
        />
      </SignerCard>
    </div>
  );

  const renderReviewStep = () => {
    const photoCount = PHOTO_TYPES_BY_INSPECTION[type].filter(
      pt => formState.standardPhotos[pt.key] || saved?.keys.has(pt.key)
    ).length;
    const additionalCount = formState.additionalPhotos.length + (saved?.photos.filter(p => p.type === type + "_other").length ?? 0);
    const missingPhotos = missingStandardPhotos(type, formState, saved?.keys);
    const jobRef = job?.external_job_number?.trim() || "ref pending";

    // Determine "Collected" status – pickup inspection is complete if job already has one,
    // or if we're currently submitting a pickup with all mandatory fields filled
    const hasPickupComplete = job?.has_pickup_inspection === true;
    const isCollected =
      hasPickupComplete ||
      (type === "pickup" &&
        !!formState.odometer &&
        !!formState.fuelLevel &&
        !!formState.driverName &&
        driverSigned &&
        !!formState.customerName &&
        customerSigned);


    // For delivery review, show the saved pickup checklist from the job data
    const savedPickup = job?.inspections?.find((i) => i.type === "pickup") ?? null;

    return (
      <div className="space-y-4">
        {/* Job + status (the page header already says "Review") */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border bg-card p-3">
          <div className="flex min-w-0 items-center gap-2 text-sm">
            <span className="truncate font-mono font-medium text-foreground">{jobRef}</span>
            {job?.vehicle_reg && <UKPlate size="compact" reg={job.vehicle_reg} />}
          </div>
          <div className="flex items-center gap-2">
            {isCollected ? (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-success/20 text-success">
                ✓ Collected
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-muted text-muted-foreground">
                Collection Incomplete
              </span>
            )}
            {type === "delivery" && (
              <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium bg-primary/20 text-primary">
                Delivery review
              </span>
            )}
          </div>
        </div>


        {/* Evidence lifecycle status — surfaces in-flight/failed uploads
            for this job so the driver knows the queue truth at submit time. */}
        {jobId && (
          <div className="flex justify-center">
            <EvidenceStatusBadges jobId={jobId} />
          </div>
        )}

        {missingPhotos.length > 0 && (
          <div role="alert" className="space-y-3 rounded-2xl border border-warning-border bg-warning-soft p-4">
            <p className="flex items-start gap-2 text-sm">
              <AlertTriangle aria-hidden className="h-5 w-5 shrink-0 text-warning" />
              <span>
                <strong className="block">Missing photos</strong>
                {missingPhotos.join(", ")}. Add them now, while you are with the vehicle.
              </span>
            </p>
            <Button type="button" variant="outline" className="h-11 w-full" onClick={() => setCurrentStep(type === "pickup" ? 3 : 2)}>
              <Camera className="h-4 w-4" /> Add missing photos
            </Button>
          </div>
        )}

        <Card className="space-y-3 rounded-2xl p-4">
          <h3 className="text-base font-semibold">Inspection summary</h3>
          <div className="space-y-2 text-sm">
            <div className="flex justify-between">
              <span className="text-muted-foreground">Type:</span>
              <span className="capitalize font-medium">{type}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Odometer:</span>
              <span>{formState.odometer || "—"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Fuel Level:</span>
              <span>{formState.fuelLevel || "—"}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Damages:</span>
              <span>
                {savedDamageCount + formState.damages.length > 0
                  ? savedDamageCount + formState.damages.length
                  : formState.damageDeclaration === "none_found"
                    ? "None found (confirmed)"
                    : "Not stated"}
              </span>
            </div>
            {formState.damages.length > 0 && (
              <ul className="list-disc list-inside text-xs text-muted-foreground pl-2">
                {formState.damages.map((d) => (
                  <li key={d.tempId}>
                    {damageLabel(d)}: {d.damageTypes.join(", ")}
                    {d.severity ? ` (${d.severity})` : ""}
                  </li>
                ))}
              </ul>
            )}
            <div className="flex justify-between">
              <span className="text-muted-foreground">Standard Photos:</span>
              <span>{photoCount}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Additional Photos:</span>
              <span>{additionalCount}</span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Driver:</span>
              <span>
                <span className={driverSigned ? "font-medium text-success" : "font-medium text-destructive"}>
                  {driverSigned ? "Signed" : "Not signed"}
                </span>
              </span>
            </div>
            <div className="flex justify-between">
              <span className="text-muted-foreground">Customer:</span>
              <span>
                <span className={customerSigned ? "font-medium text-success" : "font-medium text-destructive"}>
                  {customerSigned ? "Signed" : "Not signed"}
                </span>
              </span>
            </div>
          </div>
        </Card>

        {/* Current inspection checklist (pickup) */}
        {type === "pickup" && (
          <Card className="space-y-3 rounded-2xl p-4">
            <h3 className="text-base font-semibold">Pickup checklist</h3>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
              {REVIEW_CHECKLIST.map(({ field, label }) => {
                const val = formState[field];
                if (!val) return null;
                return (
                  <div key={field} className="flex justify-between py-0.5">
                    <span className="text-muted-foreground text-xs">{label}:</span>
                    <span className="font-medium text-xs">{val}</span>
                  </div>
                );
              })}
            </div>
            {formState.notes && (
              <DriverNote label="Driver notes">{formState.notes}</DriverNote>
            )}
          </Card>
        )}

        {/* Saved pickup checklist (shown on delivery review) */}
        {type === "delivery" && savedPickup && (
          <details className="space-y-3 rounded-2xl border bg-card p-4">
            <summary className="cursor-pointer font-medium">Collection checklist</summary>
            <div className="grid grid-cols-2 gap-x-4 gap-y-1 text-sm">
              {[
                { key: "vehicle_condition" as const, label: "Vehicle Condition" },
                { key: "light_condition" as const, label: "Light Condition" },
                { key: "oil_level_status" as const, label: "Oil Level" },
                { key: "water_level_status" as const, label: "Water Level" },
                { key: "handbook" as const, label: "Handbook" },
                { key: "service_book" as const, label: "Service Book" },
                { key: "mot" as const, label: "MOT" },
                { key: "v5" as const, label: "V5" },
                { key: "parcel_shelf" as const, label: "Parcel Shelf" },
                { key: "spare_wheel_status" as const, label: "Spare Wheel" },
                { key: "tool_kit" as const, label: "Tool Kit" },
                { key: "tyre_inflation_kit" as const, label: "Tyre Inflation Kit" },
                { key: "locking_wheel_nut" as const, label: "Locking Wheel Nut" },
                { key: "sat_nav_working" as const, label: "Sat Nav Working" },
                { key: "alloys_or_trims" as const, label: "Alloys / Trims" },
                { key: "alloys_damaged" as const, label: "Alloys Damaged" },
                { key: "wheel_trims_damaged" as const, label: "Wheel Trims Damaged" },
                { key: "number_of_keys" as const, label: "Number of Keys" },
                { key: "ev_charging_cables" as const, label: "EV Charging Cables" },
                { key: "aerial" as const, label: "Aerial" },
                { key: "customer_paperwork" as const, label: "Customer Paperwork" },
              ].map(({ key, label }) => {
                const val = savedPickup[key];
                if (!val || val === "") return null;
                return (
                  <div key={key} className="flex justify-between py-0.5">
                    <span className="text-muted-foreground text-xs">{label}:</span>
                    <span className="font-medium text-xs">{String(val)}</span>
                  </div>
                );
              })}
            </div>
            {savedPickup.notes && (
              <DriverNote label="Driver notes">{savedPickup.notes}</DriverNote>
            )}
          </details>
        )}

        <div className="rounded-lg bg-muted p-3">
          <p className="text-sm text-foreground">
            Check the report before submitting. You can’t edit it afterwards.
          </p>
        </div>

        {/*
          Single canonical storage failure surface.
          Priority: a real submit failure (submitStorageFailure) wins
          over a passive probe block, so the driver only ever sees one
          red card with one set of recovery actions. Suppressing the
          destructive toast on the failure path is what stops the
          previous duplicate (toast + card) from rendering at once.
        */}
        {submitStorageFailure ? (
          <StorageFailureCard
            failure={submitStorageFailure}
            retrying={retryingStaging}
            onRetry={handleRetryStaging}
          />
        ) : storageHealth?.status === "blocked" ? (
          <StorageFailureCard
            failure={storageHealth.failure}
            retrying={probing}
            onRetry={() => {
              setProbing(true);
              probeLocalStorageHealth()
                .then((h) => { setStorageHealth(h); setProbing(false); })
                .catch(() => setProbing(false));
            }}
          />
        ) : null}


        <Button
          className="w-full"
          size="lg"
          onClick={() => setShowConfirmationModal(true)}
          disabled={
            submitting ||
            retryingStaging ||
            probing ||
            !!submitStorageFailure ||
            storageHealth?.status === "blocked"
          }
          data-testid="inspection-submit-button"
        >
          {submitting || retryingStaging ? (
            <>
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
              {retryingStaging ? "Trying again…" : "Submitting…"}
            </>
          ) : probing ? (
            "Checking storage…"
          ) : submitStorageFailure ? (
            "Submit blocked — resolve photo error above"
          ) : storageHealth?.status === "blocked" ? (
            "Submit blocked — fix storage above"
          ) : (
            "Submit Report"
          )}
        </Button>
      </div>
    );
  };

  const renderCollectionChecklist = () => {
    const equipment = [
      { field: "handbook" as const, label: "Handbook" },
      { field: "serviceBook" as const, label: "Service Book" },
      { field: "mot" as const, label: "MOT" },
      { field: "v5" as const, label: "V5" },
      { field: "parcelShelf" as const, label: "Parcel Shelf" },
      { field: "spareWheel" as const, label: "Spare Wheel" },
      { field: "toolKit" as const, label: "Tool Kit" },
      { field: "tyreInflationKit" as const, label: "Tyre Inflation Kit" },
      { field: "lockingWheelNut" as const, label: "Locking Wheel Nut" },
      { field: "satNavWorking" as const, label: "Sat Nav Working" },
      { field: "evChargingCables" as const, label: "EV Charging Cables" },
      { field: "aerial" as const, label: "Aerial" },
      { field: "customerPaperwork" as const, label: "Customer Paperwork" },
    ];
    const keys = parseInt(formState.numberOfKeys, 10) || 0;
    return (
      <div className="space-y-4">
        <StepSection title="Conditions" description="How the vehicle and light are at collection.">
          <ChoiceChips
            label="Vehicle condition"
            required
            idPrefix="vc"
            value={formState.vehicleCondition}
            options={["Clean", "Dirty", "Wet", "Snow Covered", "Iced Over"]}
            onChange={(v) => updateField("vehicleCondition", v)}
          />
          <ChoiceChips
            label="Light"
            required
            idPrefix="lc"
            value={formState.lightCondition}
            options={["Good", "Poor", "Dark", "Artificial", "Raining"]}
            onChange={(v) => updateField("lightCondition", v)}
          />
          <div className="grid grid-cols-2 gap-3">
            <ChoiceChips label="Oil level" idPrefix="oil" columns={2} value={formState.oilLevel} options={["Ok", "Issue"]} onChange={(v) => updateField("oilLevel", v)} />
            <ChoiceChips label="Water level" idPrefix="water" columns={2} value={formState.waterLevel} options={["Ok", "Issue"]} onChange={(v) => updateField("waterLevel", v)} />
          </div>
        </StepSection>

        <StepSection title="Keys">
          <div>
            <p id="label-keys" className="mb-2 text-sm font-medium">Number of keys *</p>
            <div className="flex items-center gap-3" role="group" aria-labelledby="label-keys">
              <Button
                type="button"
                variant="outline"
                className="h-12 w-12 rounded-xl text-xl"
                aria-label="One fewer key"
                onClick={() => { if (keys > 0) updateField("numberOfKeys", String(keys - 1)); }}
                disabled={!formState.numberOfKeys || keys <= 0}
              >
                −
              </Button>
              <Input
                type="number"
                inputMode="numeric"
                min="0"
                step="1"
                aria-labelledby="label-keys"
                value={formState.numberOfKeys}
                onChange={(e) => updateField("numberOfKeys", e.target.value.replace(/[^0-9]/g, ""))}
                className="h-12 w-20 text-center text-lg font-semibold"
                placeholder="0"
              />
              <Button
                type="button"
                variant="outline"
                className="h-12 w-12 rounded-xl text-xl"
                aria-label="One more key"
                onClick={() => updateField("numberOfKeys", String(keys + 1))}
              >
                +
              </Button>
            </div>
          </div>
        </StepSection>

        <StepSection title="Equipment" description="Is each item with the vehicle?">
          <div className="divide-y">
            {equipment.map(({ field, label }) => (
              <div key={field} className="grid grid-cols-[1fr_auto] items-center gap-3 py-2 first:pt-0 last:pb-0">
                <p id={`label-${field}`} className="text-sm font-medium">{label}</p>
                <div role="radiogroup" aria-labelledby={`label-${field}`} className="grid w-[168px] grid-cols-3 gap-1 min-[400px]:w-[192px]">
                  {YES_NO_NA.map((opt) => {
                    const on = formState[field] === opt;
                    return (
                      <button
                        key={opt}
                        id={`${field}-${opt === "N/A" ? "na" : opt.toLowerCase()}`}
                        type="button"
                        role="radio"
                        aria-checked={on}
                        onClick={() => updateField(field, opt)}
                        className={
                          "min-h-[40px] rounded-lg border text-sm font-medium transition-colors " +
                          (on ? "border-primary bg-primary text-primary-foreground" : "border-border bg-card hover:bg-muted active:bg-muted")
                        }
                      >
                        {opt}
                      </button>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        </StepSection>

        <StepSection title="Wheels">
          <ChoiceChips label="Alloys or trims" idPrefix="aot" columns={2} value={formState.alloysOrTrims} options={["Alloys", "Trims"]} onChange={(v) => updateField("alloysOrTrims", v)} />
          {formState.alloysOrTrims === "Alloys" && (
            <ChoiceChips label="Alloys damaged?" idPrefix="ad" columns={2} value={formState.alloysDamaged} options={["Yes", "No"]} onChange={(v) => updateField("alloysDamaged", v)} />
          )}
          {formState.alloysOrTrims === "Trims" && (
            <ChoiceChips label="Wheel trims damaged?" idPrefix="wtd" columns={2} value={formState.wheelTrimsDamaged} options={["Yes", "No"]} onChange={(v) => updateField("wheelTrimsDamaged", v)} />
          )}
        </StepSection>

        {/* Driver notes: optional, but must read as an invitation, not small print.
            docs/visual-refinement/DESIGN_SYSTEM.md#driver-notes */}
        <Card className="space-y-3 rounded-2xl p-4">
          <div className="flex items-start justify-between gap-3">
            <Label htmlFor="notes" className="flex items-center gap-2 text-base font-semibold leading-tight">
              <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary" aria-hidden>
                <MessageSquareText className="h-4 w-4" />
              </span>
              Driver notes
            </Label>
            <span className="shrink-0 rounded-full border border-neutral-border bg-neutral-soft px-2 py-0.5 text-xs font-medium text-neutral">
              Optional
            </span>
          </div>
          <p id="notes-help" className="text-[13px] leading-snug text-muted-foreground">
            Anything the next person should know. Shown on the report.
          </p>
          <Textarea
            id="notes"
            aria-describedby="notes-help"
            placeholder="e.g. Keys left with reception, light scuff not caused in transit…"
            value={formState.notes}
            onChange={(e) => updateField("notes", e.target.value)}
            className="min-h-[112px] resize-y rounded-xl border-primary/25 bg-card text-base leading-relaxed shadow-none focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:ring-offset-0"
          />
        </Card>
      </div>
    );
  };

  // ───────────────── RENDER BY STEP ─────────────────

  const renderPickupStep = (step: number) => {
    switch (step) {
      case 1: return renderOdometerFuel();
      case 2: return renderCollectionChecklist();
      case 3: return renderPhotosStep();
      case 4: return renderDamageStep();
      case 5: return renderSignaturesStep();
      case 6: return renderReviewStep();
      default: return null;
    }
  };

  const renderDeliveryStep = (step: number) => {
    switch (step) {
      case 1: return renderOdometerFuel();
      case 2: return renderPhotosStep();
      case 3: return renderDamageStep();
      case 4: return renderSignaturesStep();
      case 5: return renderReviewStep();
      default: return null;
    }
  };




  const renderCurrentStep = () => {
    try {
      return type === "pickup"
        ? renderPickupStep(currentStep)
        : renderDeliveryStep(currentStep);
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Unknown error";
      console.error("InspectionFlow step render error:", e);
      // Only set error state if not already showing an error (avoid re-render loop)
      if (!stepError) {
        // Use queueMicrotask to avoid setState during render
        queueMicrotask(() => setStepError(msg));
      }
      return null;
    }
  };

  // ───────────────── SHELL ─────────────────

  return (
    <div className="min-h-screen bg-background">
      {camera}
      {successMoment && (
        <SuccessMoment
          variant={successMoment.variant}
          onDone={() => void clearBackLayers().then(() => navigate(successMoment.dest, {
            replace: true,
            state: successMoment.variant === "delivery-completed" && driverGate.isDriverOnly
              ? { checkExpensesFor: jobId } : null,
          }))}
        />
      )}
      <AppHeader
        title={`${type === "pickup" ? "Pickup" : "Delivery"} Inspection`}
        subtitle={`Step ${currentStep} of ${totalSteps}${STEP_NAMES[type][currentStep - 1] ? ` · ${STEP_NAMES[type][currentStep - 1]}` : ""}`}
        showBack
        onBack={() => navigate(`/jobs/${jobId}${window.location.search}`)}
      />

      <InspectionVehicleHeader
        step={currentStep}
        registration={job.vehicle_reg}
        make={job.vehicle_make}
        model={job.vehicle_model}
      />

      <div className="px-4 pt-2">
        <div
          className="w-full bg-muted rounded-full h-1.5"
          aria-label={`Step ${currentStep} of ${totalSteps}`}
          role="progressbar"
          aria-valuemin={1}
          aria-valuemax={totalSteps}
          aria-valuenow={currentStep}
        >
          <div
            className="bg-primary h-1.5 rounded-full transition-[width] duration-300 motion-reduce:transition-none"
            style={{ width: `${(currentStep / totalSteps) * 100}%` }}
          />
        </div>
      </div>

      {/* Bottom padding clears the home indicator so Next/Submit is never
          under it when scrolled to the end (env() is 0 elsewhere). */}
      <div className={`pt-4 pb-[calc(6rem+env(safe-area-inset-bottom))] ${currentStep === signatureStepNumber ? "px-2 sm:px-4" : "px-4"}`}>
        {saved && <p className="mb-3 rounded-xl border bg-card p-3 text-sm" role="status">
          Reopened inspection · Saved photos ({saved.photos.length}) and damage records ({savedDamageCount}) will be kept.
          Review the details and sign again.
        </p>}
        {/*
          Early-warning surface (non-review steps only). Uses the same
          canonical card so the driver sees one consistent UX from the
          first probe through to the final submit attempt. Hidden on
          the review step because the review step renders its own copy
          (with retry tied to handleRetryStaging). This guarantees the
          card never appears twice on the same screen.
        */}
        {storageHealth?.status === "blocked" && currentStep !== totalSteps && (
          <div className="mb-4">
            <StorageFailureCard
              dense
              failure={storageHealth.failure}
              retrying={probing}
              onRetry={() => {
                setProbing(true);
                probeLocalStorageHealth()
                  .then((h) => { setStorageHealth(h); setProbing(false); })
                  .catch(() => setProbing(false));
              }}
            />
          </div>
        )}
        {stepError ? (
          <Card className="p-6 text-center space-y-3">
            <p className="text-sm text-destructive font-medium">Something went wrong on this step</p>
            <p className="text-xs text-muted-foreground">{stepError}</p>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                setStepError(null);
                // Force a re-render by toggling step
                setCurrentStep((s) => s);
              }}
            >
              Tap to retry
            </Button>
          </Card>
        ) : (
          <>
            {renderCurrentStep()}
          </>
        )}

        <div className="fixed bottom-0 inset-x-0 z-30 flex justify-between gap-3 border-t bg-background/95 backdrop-blur px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
          <Button
            variant="outline"
            onClick={prevStep}
            disabled={currentStep === 1 || capturing}
            className="gap-2 min-h-11"
          >
            <ChevronLeft className="h-4 w-4" />
            Previous
          </Button>
          {currentStep < totalSteps && (
            <Button onClick={nextStep} disabled={capturing || !!stepError} className="gap-2 min-h-11">
              {capturing ? (
                <Loader2 className="h-4 w-4 animate-spin" />
              ) : (
                <>
                  Next
                  <ChevronRight className="h-4 w-4" />
                </>
              )}
            </Button>
          )}
        </div>
      </div>

      <Dialog
        open={showConfirmationModal}
        onOpenChange={setShowConfirmationModal}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center justify-between">
              Confirmation
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setShowConfirmationModal(false)}
              >
                <X className="h-4 w-4" />
              </Button>
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-4">
            <p className="text-sm">
              Please confirm that{" "}
              <strong>{formState.driverName || "Driver"}</strong> and{" "}
              <strong>{formState.customerName || "Customer"}</strong> have
              reviewed all details.
            </p>
            {missingStandardPhotos(type, formState, saved?.keys).length > 0 && (
              <p className="text-sm font-medium">
                Submitting without: {missingStandardPhotos(type, formState, saved?.keys).join(", ")}.
              </p>
            )}
            <p className="text-sm text-destructive font-medium">
              You will not be able to make any changes after confirming.
            </p>
            <div className="flex gap-3 pt-4">
              <Button
                variant="outline"
                onClick={() => setShowConfirmationModal(false)}
                className="flex-1"
              >
                Close
              </Button>
              <Button
                onClick={() => {
                  setShowConfirmationModal(false);
                  handleFinalSubmit();
                }}
                className="flex-1"
                disabled={submitting}
              >
                {submitting ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  "Confirm"
                )}
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Draft restore prompt */}
      <Dialog open={showDraftPrompt} onOpenChange={setShowDraftPrompt}>
        <DialogContent className="max-w-sm">
          <DialogHeader>
            <DialogTitle>Resume from draft?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">
            You have an unsaved draft for this inspection. Would you like to continue where you left off?
          </p>
          <div className="flex gap-3 pt-2">
            <Button variant="outline" className="flex-1" onClick={handleDiscardDraft}>Start Fresh</Button>
            <Button className="flex-1" onClick={handleRestoreDraft}>Resume</Button>
          </div>
        </DialogContent>
      </Dialog>

      {/* Photo label modal */}
      <PhotoLabelModal
        isOpen={showPhotoLabelModal}
        previewUrl={pendingPhotoPreview}
        onSave={(label) => {
          if (pendingPhotoFile) {
            addAdditionalPhoto(pendingPhotoFile, label);
          }
          if (pendingPhotoPreview) URL.revokeObjectURL(pendingPhotoPreview);
          setPendingPhotoFile(null);
          setPendingPhotoPreview(null);
          setShowPhotoLabelModal(false);
        }}
        onSkip={() => {
          if (pendingPhotoFile) {
            addAdditionalPhoto(pendingPhotoFile, "Unlabelled");
          }
          if (pendingPhotoPreview) URL.revokeObjectURL(pendingPhotoPreview);
          setPendingPhotoFile(null);
          setPendingPhotoPreview(null);
          setShowPhotoLabelModal(false);
        }}
      />
    </div>
  );
};
