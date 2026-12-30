import { BookingConflict } from "@/lib/bookingConflict";
import { BookingGaps, ScheduleChanges } from "@/features/jobs/components/BookingChecks";
// src/pages/JobForm.tsx
import { useEffect, useLayoutEffect, useRef, useState, useCallback, useMemo, type ComponentType, type ReactNode, type WheelEvent } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { resolveBackTarget, withFrom } from "@/lib/navigationUtils";
import { AppHeader } from "@/components/AppHeader";
import { FormSkeleton } from "@/components/skeletons";
import { JobCreatedWithFollowupError } from "@/lib/jobCreationError";
import { validateBooking, errorsForSection, normalizeUkPostcode } from "@/features/jobs/bookingValidation";
import { WorkspaceNav, WorkspaceOverview, OptionalFields, WORKSPACE_SECTIONS, sectionForField, type WorkspaceView, type WorkspaceSection } from "@/features/jobs/components/JobFormWorkspace";
import { BookingFinalReview } from "@/features/jobs/components/BookingFinalReview";
import { useClients } from "@/hooks/useClients";
import { CompactVehicleStatus } from "@/features/jobs/components/VehicleComplianceCard";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Badge } from "@/components/ui/badge";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";
// Native select used instead of Radix Select to avoid BubbleSelect DOM crash
import { useCreateJob, useUpdateJob, useJob } from "@/hooks/useJobs";
import { toast } from "@/hooks/use-toast";
import { Loader2, MapPin, Navigation, Search, UserCheck, ChevronsUpDown, X, ArrowRight, ArrowLeft, PoundSterling, Plus, List as ListIcon } from "lucide-react";
import { CAR_MAKES, getModelsForMake } from "@/lib/carData";
import { catalogueMake, catalogueModel, planAutofill, resolveVehicleIdentity, type AutofillField } from "@/lib/vehicleIdentity";
import { isValidUkPostcode, calculateRoute, type RouteResult } from "@/lib/mapsApi";
import { computeJobCaz, lookupCazZone } from "@/lib/cazLookup";
import { jobSourceOptions, resolveJobSourceForSave } from "@/lib/jobSource";
import type { VehicleLookupResult } from "@/lib/vehicleLookupApi";
import { JobVehicleLookup } from "@/features/jobs/components/JobVehicleLookup";
import { isFeatureEnabled } from "@/lib/featureFlags";
import { ukDate } from "@/lib/formatDisplay";
import { dayLabel, ukToday } from "@/lib/collectionDate";
import { clearBackLayers } from "@/lib/backStack";
import { useBackSteps } from "@/hooks/useBackLayer";
import { saveDraft, loadDraft, clearDraft, draftKey } from "@/lib/autosave";
import { hapticSuccess, hapticError } from "@/lib/haptics";
import { notifyJobAssigned } from "@/lib/pushApi";
import { lookupPostcodeDetailed, postcodeLookupMessage, type AddressSuggestion } from "@/lib/postcodeApi";
import { BusinessSearchInput } from "@/components/BusinessSearchInput";
import { AddressCheck } from "@/components/AddressCheck";
import { AddressSearchInput } from "@/components/AddressSearchInput";
import { getPlaceDetails, type BusinessResult } from "@/lib/businessSearchApi";
import { logClientEvent } from "@/lib/logger";
import { supabase } from "@/integrations/supabase/client";
import { getOrgId } from "@/lib/orgHelper";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ClientPickerCombobox } from "@/features/clients/components/ClientPickerCombobox";
import { ClientFormModal } from "@/features/clients/components/ClientFormModal";
import { Checkbox } from "@/components/ui/checkbox";
import { PricingSuggestionPanel } from "@/components/PricingSuggestionPanel";
import { useAuth } from "@/context/AuthContext";
import { SectionCard, SectionHeader, AdvisoryNote, StatusPill } from "@/components/ui-kit";
import { BODY_TYPES, BODY_TYPE_LABELS, isBodyType } from "@/features/damage/bodyTypes";
import { inferBodyTypeFromModel } from "@/features/damage/bodyTypeFromModel";
type ErrorMap = Record<string, string>;

// Native selects: 16px on phones so iOS does not zoom the page on focus.
const SELECT_CLASS = "mt-1 flex h-10 w-full items-center rounded-md border border-input bg-card px-3 py-2 text-base sm:text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 aria-[invalid=true]:border-destructive";
// A focused number input changes value under the mouse wheel; never let a scroll edit a price.
const blurOnWheel = (e: WheelEvent<HTMLInputElement>) => e.currentTarget.blur();
// A route call that never answers must not leave the booking stuck on "Calculating route…".
const ROUTE_TIMEOUT_MS = 15_000;
const GBP = new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" });

interface JobFormDraft {
  vehicleMake: string;
  vehicleModel: string;
  customMake: boolean;
  customModel: boolean;
  vehicle_colour?: string;
  vehicle_year?: string;
  [key: string]: unknown;
}

/** What a wide-screen layout is given to arrange. The form, its rules and saving all stay here. */
export interface JobDeskProps {
  isEdit: boolean;
  state: "loading" | "failed" | "ready";
  retry: () => unknown;
  onLeave: () => void;
  ready?: {
    registration: string;
    reviewing: boolean;
    form: ReactNode;
    dialogs: ReactNode;
    details: React.ComponentProps<typeof BookingFinalReview>["details"];
    compliance: ReactNode;
    /** Every problem found so far, by section, whether or not it has been pointed out yet. */
    problems: Record<WorkspaceSection, string[]>;
    route: string;
    driver: string | null;
    price: string | null;
    client: string;
    busy: boolean;
    routeLoading: boolean;
    confirmed: boolean;
    onConfirm: (checked: boolean) => void;
    onCheck: () => void;
    onSave: () => void;
    onSaveDraft: () => void;
    /** Goes to a section, pointing at the first thing wrong in it. */
    onOpen: (section: WorkspaceSection) => void;
  };
}

export const JobForm = ({ Desk }: Readonly<{ Desk?: ComponentType<JobDeskProps> }> = {}) => {
  const { jobId } = useParams();
  const [revision, setRevision] = useState(0);
  return <BookingEditor key={`${jobId ?? "create"}-${revision}`} Desk={Desk} restart={() => setRevision(n => n + 1)} />;
};

function BookingEditor({ Desk, restart }: Readonly<{ Desk?: ComponentType<JobDeskProps>; restart: () => void }>) {
  const navigate = useNavigate();
  const { jobId } = useParams();
  const [searchParams] = useSearchParams();
  const isEdit = !!jobId;
  const backTarget = resolveBackTarget(searchParams, isEdit ? `/jobs/${jobId}` : "/jobs");

  const { data: existingJob, isLoading: jobLoading, refetch: retryJob } = useJob(jobId ?? "");
  const createMutation = useCreateJob();
  const updateMutation = useUpdateJob();

  const formRef = useRef<HTMLFormElement | null>(null);
  const [view, setView] = useState<WorkspaceView>("vehicle");
  const [reviewed, setReviewed] = useState<Partial<Record<WorkspaceSection, string>>>({});
  const [confirmedSignature, setConfirmedSignature] = useState<string | null>(null);
  const savingRef = useRef(false);
  const [savingBooking, setSavingBooking] = useState(false);
  const [snapshot, setSnapshot] = useState<Record<string, string>>({});
  const snapshotKey = useRef("");
  const [lookupPresentation, setLookupPresentation] = useState<VehicleLookupResult | null>(null);
  const refreshSummary = useCallback(() => {
    if (!formRef.current) return;
    const values: Record<string, string> = {};
    new FormData(formRef.current).forEach((value, key) => {
      if (typeof value === "string") values[key] = value;
    });
    const key = JSON.stringify(values);
    if (key !== snapshotKey.current) {
      snapshotKey.current = key;
      setSnapshot(values);
    }
  }, []);
  // Programmatic hydration and controlled picker changes are not always DOM change events.
  useLayoutEffect(() => { refreshSummary(); });
  const changeView = (next: WorkspaceView) => {
    if (savingRef.current || next === view) return;
    setConfirmedSignature(null);
    setView(next);
    if (typeof window !== "undefined" && window.scrollY > 0) window.scrollTo(0, 0);
  };
  const [errors, setErrors] = useState<ErrorMap>({});
  // Edit mode has no autosave: remember unsaved changes so Back can warn first.
  const [editDirty, setEditDirty] = useState(false);
  const [leaveConfirmOpen, setLeaveConfirmOpen] = useState(false);
  const markEditDirty = () => { if (isEdit) setEditDirty(true); };
  useEffect(() => {
    if (!editDirty) return;
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [editDirty]);
  // The phone's Back button asks first too, instead of dropping the changes.
  useBackSteps(editDirty ? 1 : 0, () => {
    leaveTo.current = null;
    if (!savingRef.current) setLeaveConfirmOpen(true);
    return false;
  }, true);
  /** Where a menu link on the wide screen was going when it was stopped to ask first. */
  const leaveTo = useRef<string | null>(null);
  const handleBack = () => {
    leaveTo.current = null;
    if (editDirty && !savingRef.current) { setLeaveConfirmOpen(true); return; }
    navigate(backTarget);
  };

  // Vehicle make/model selection state — SINGLE SOURCE OF TRUTH
  const [vehicleMake, setVehicleMake] = useState<string>("");
  const [vehicleModel, setVehicleModel] = useState<string>("");
  const [customMake, setCustomMake] = useState(false);
  const [customModel, setCustomModel] = useState(false);
  // For custom inputs, we use controlled values to avoid defaultValue conflicts
  const [customMakeValue, setCustomMakeValue] = useState("");
  const [customModelValue, setCustomModelValue] = useState("");
  /** Values the last vehicle lookup wrote, to tell them apart from manual entries. */
  const lookupAutofill = useRef<Partial<Record<AutofillField, string>>>({});
  // Body type (drives the damage-diagram template). Follows make/model until
  // the admin chooses explicitly; a value already saved on the job wins.
  const [bodyType, setBodyType] = useState("");
  const [bodyTypeTouched, setBodyTypeTouched] = useState(false);
  // Mirrors bodyTypeTouched synchronously: hydration and the suggestion effect
  // run in the same commit, so the state value alone would be stale there.
  const bodyTypeTouchedRef = useRef(false);
  const markBodyTypeTouched = (v: boolean) => {
    bodyTypeTouchedRef.current = v;
    setBodyTypeTouched(v);
  };

  // Driver assignment state
  const [selectedDriverId, setSelectedDriverId] = useState<string | null>(null);
  const [selectedDriverName, setSelectedDriverName] = useState<string | null>(null);
  const [driverPickerOpen, setDriverPickerOpen] = useState(false);
  const [driverSearch, setDriverSearch] = useState("");

  // Client linking state. New jobs must name their client (it's what puts
  // them in the client's portal and invoice list) unless explicitly marked
  // as a one-off.
  const [selectedClientId, setSelectedClientId] = useState<string | null>(null);
  const [oneOffJob, setOneOffJob] = useState(false);
  const [newClientOpen, setNewClientOpen] = useState(false);

  // Admin-only pricing state (manual override + per-job rate overrides)
  const { isAdmin, isSuperAdmin, user } = useAuth();
  const canEditPricing = isAdmin || isSuperAdmin;
  const [adminPriceInput, setAdminPriceInput] = useState<string>("");
  const [ratePerMileInput, setRatePerMileInput] = useState<string>("");
  const [minimumChargeInput, setMinimumChargeInput] = useState<string>("");

  const parseNumOrNull = (v: string): number | null => {
    const t = v.trim();
    if (!t) return null;
    const n = Number(t);
    return Number.isFinite(n) && n >= 0 ? n : null;
  };

  // A super admin can read several organisations; only show drivers/clients of this booking.
  const { data: bookingOrgId, isError: organisationError } = useQuery({
    queryKey: ["job-form-organisation", user?.id, jobId ?? "new", (existingJob as { org_id?: string } | undefined)?.org_id],
    queryFn: async () => (existingJob as { org_id?: string } | undefined)?.org_id ?? await getOrgId(),
    enabled: !isEdit || !!existingJob,
    staleTime: 60_000,
  });
  const { data: activeDrivers } = useQuery({
    queryKey: ["job-form-drivers", bookingOrgId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("driver_profiles")
        .select("id, full_name, display_name, phone, is_active, trade_plate_number")
        .eq("org_id", bookingOrgId!)
        .eq("is_active", true)
        .order("full_name", { ascending: true })
        .limit(1000);
      if (error) throw error;
      return data ?? [];
    },
    enabled: !!bookingOrgId,
    staleTime: 60_000,
  });

  const { data: bookingClients } = useClients({ search: "" });
  const linkedClient = bookingClients?.find(c => c.id === selectedClientId && c.org_id === bookingOrgId);

  const filteredDrivers = useMemo(() => {
    if (!activeDrivers) return [];
    if (!driverSearch.trim()) return activeDrivers;
    const s = driverSearch.toLowerCase();
    return activeDrivers.filter(
      (d) =>
        d.full_name.toLowerCase().includes(s) ||
        d.display_name?.toLowerCase().includes(s) ||
        d.phone?.toLowerCase().includes(s) ||
        d.trade_plate_number?.toLowerCase().includes(s)
    );
  }, [activeDrivers, driverSearch]);

  // Autosave draft state
  const [showDraftPrompt, setShowDraftPrompt] = useState(false);
  // Company search boxes are controlled; they read restored values from here.
  const [restoredCompany, setRestoredCompany] = useState<{ pickup?: string; delivery?: string }>({});
  const draftTouched = useRef(false);
  const dk = isEdit ? "" : draftKey("newJob", "create");

  // Route calculation state
  const [routeResult, setRouteResult] = useState<RouteResult | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  // CAZ/ULEZ — pure/synchronous lookup, kept live in step with route calc
  // so the pricing panel's advisory suggestion can include it.
  const [cazRisk, setCazRisk] = useState<{ zoneCount: number; estimatedCost: number } | null>(null);
  const [mapsEnabled, setMapsEnabled] = useState(false);
  const routeDebounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const routeGeneration = useRef(0);
  const routePair = useRef("");
  const autosaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (autosaveTimer.current) clearTimeout(autosaveTimer.current); }, []);

  // Postcode lookup state
  const [pickupSuggestions, setPickupSuggestions] = useState<AddressSuggestion[]>([]);
  const [deliverySuggestions, setDeliverySuggestions] = useState<AddressSuggestion[]>([]);
  const [pickupLookupLoading, setPickupLookupLoading] = useState(false);
  const [deliveryLookupLoading, setDeliveryLookupLoading] = useState(false);
  const [pickupLookupError, setPickupLookupError] = useState("");
  const [deliveryLookupError, setDeliveryLookupError] = useState("");
  const addressRevision = useRef({ pickup: 0, delivery: 0 });

  // Track if edit data has been hydrated
  const [originalJob, setOriginalJob] = useState<typeof existingJob>();
  const [conflict, setConflict] = useState(false);
  const [reviewConflict, setReviewConflict] = useState(false);
  const [reloading, setReloading] = useState(false);
  const reloadEdit = async () => {
    if (reloading) return;
    setReloading(true);
    try {
      const latest = await retryJob();
      if (latest.error || !latest.data?.updated_at) throw new BookingConflict();
      await clearBackLayers();
      restart();
    } catch {
      setReloading(false);
      toast({ title: "Could not reload booking", description: "Your changes are still here. Try again when connected.", variant: "destructive" });
    }
  };

  useEffect(() => {
    isFeatureEnabled("MAPS_ENABLED").then(setMapsEnabled);
  }, []);

  // Restore partial drafts too: a booking is often interrupted between sections.
  const hasDraftContent = (d: Record<string, unknown>) =>
    ["vehicle_reg", "vehicleMake", "vehicleModel", "vehicle_colour", "vehicle_year", "external_job_number", "job_source", "selectedClientId", "oneOffJob", "selectedDriverId", "adminPriceInput", "ratePerMileInput", "minimumChargeInput", "job_date", "earliest_delivery_date"].some(key => !!d[key])
    || Object.entries(d).some(([key, value]) => /^(pickup|delivery)_/.test(key) && typeof value === "string" && !!value.trim());

  // ─── AUTOSAVE: check for draft on mount (new job only) ───
  useEffect(() => {
    if (!dk || isEdit) return;
    const draft = loadDraft<Record<string, string> & JobFormDraft>(dk);
    if (draft?.data && hasDraftContent(draft.data)) {
      setShowDraftPrompt(true);
    }
  }, [dk, isEdit]);

  // The explicit save and exit path writes synchronously, not after the debounce.
  const persistDraftNow = useCallback(() => {
    if (!dk || isEdit || !formRef.current || savingRef.current) return false;
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    const data = new FormData(formRef.current);
    const draft: Record<string, string> = {};
    data.forEach((val, key) => {
      if (typeof val === "string") draft[key] = val;
    });
    const content = {
      ...draft,
      vehicleMake: customMake ? customMakeValue : vehicleMake,
      vehicleModel: (customModel || customMake) ? customModelValue : vehicleModel,
      customMake, customModel, customMakeValue, customModelValue,
      selectedClientId, oneOffJob, selectedDriverId, selectedDriverName, adminPriceInput, ratePerMileInput, minimumChargeInput,
    };
    saveDraft(dk, content);
    return JSON.stringify(loadDraft(dk)?.data) === JSON.stringify(content);
  }, [dk, isEdit, vehicleMake, vehicleModel, customMake, customModel, customMakeValue, customModelValue, selectedClientId, oneOffJob, selectedDriverId, selectedDriverName, adminPriceInput, ratePerMileInput, minimumChargeInput]);
  const latestPersistDraft = useRef(persistDraftNow);
  latestPersistDraft.current = persistDraftNow;
  const saveDraftFromForm = useCallback(() => {
    refreshSummary();
    if (!dk || isEdit || !formRef.current || savingRef.current) return;
    draftTouched.current = true;
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    autosaveTimer.current = setTimeout(() => latestPersistDraft.current(), 800);
  }, [dk, isEdit, refreshSummary]);

  const saveDraftAndExit = () => {
    if (!persistDraftNow()) {
      toast({ title: "Draft could not be saved", description: "Keep this screen open and try again. Your booking has not been created.", variant: "destructive" });
      return;
    }
    toast({ title: "Draft saved on this device", description: "No job has been created.", variant: "info" });
    navigate(backTarget, { replace: true });
  };
  const leaveBooking = () => {
    if (savingRef.current) return;
    if (!isEdit && draftTouched.current && !showDraftPrompt) saveDraftAndExit();
    else handleBack();
  };

  // The wide screen keeps the menu beside the form, so a menu link can leave it: keep the draft, or ask before dropping an edit.
  const onMenuLink = useRef<(e: MouseEvent) => void>(() => {});
  onMenuLink.current = (e) => {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || savingRef.current) return;
    const link = e.target instanceof Element ? e.target.closest("a[href]") : null;
    if (!(link instanceof HTMLAnchorElement) || link.target === "_blank" || link.origin !== window.location.origin) return;
    if (!isEdit) { if (draftTouched.current && !showDraftPrompt) { persistDraftNow(); } return; }
    if (!editDirty) return;
    e.preventDefault();
    e.stopPropagation();
    leaveTo.current = link.pathname + link.search + link.hash;
    setLeaveConfirmOpen(true);
  };
  useEffect(() => {
    if (!Desk) return;
    const handler = (e: MouseEvent) => onMenuLink.current(e);
    document.addEventListener("click", handler, true);
    return () => document.removeEventListener("click", handler, true);
  }, [Desk]);

  // A vehicle lookup runs from an older render's closure and changes make/model
  // state; save through the latest callback once React has rendered that state,
  // so the draft never keeps the previous vehicle's make/model.
  const latestSaveDraft = useRef(saveDraftFromForm);
  latestSaveDraft.current = saveDraftFromForm;
  const saveDraftAfterRender = () => setTimeout(() => latestSaveDraft.current(), 0);

  useEffect(() => {
    if (!isEdit && !showDraftPrompt && (draftTouched.current || selectedClientId || oneOffJob || selectedDriverId || adminPriceInput || ratePerMileInput || minimumChargeInput)) {
      latestSaveDraft.current();
    }
  }, [isEdit, showDraftPrompt, selectedClientId, oneOffJob, selectedDriverId, adminPriceInput, ratePerMileInput, minimumChargeInput]);

  const restoreBookingSelections = (d: JobFormDraft) => {
    const read = (key: string) => typeof d[key] === "string" ? d[key] as string : "";
    setSelectedClientId(read("selectedClientId") || null);
    setOneOffJob(d.oneOffJob === true);
    setSelectedDriverId(read("selectedDriverId") || null);
    setSelectedDriverName(read("selectedDriverName") || null);
    setAdminPriceInput(read("adminPriceInput"));
    setRatePerMileInput(read("ratePerMileInput"));
    setMinimumChargeInput(read("minimumChargeInput"));
  };
  const handleRestoreDraft = () => {
    if (!dk) return;
    const draft = loadDraft<JobFormDraft & { customMakeValue?: string; customModelValue?: string }>(dk);
    if (draft?.data && formRef.current) {
      const d = draft.data;
      restoreBookingSelections(d);
      setRestoredCompany({
        pickup: typeof d.pickup_company === "string" ? d.pickup_company : undefined,
        delivery: typeof d.delivery_company === "string" ? d.delivery_company : undefined,
      });
      // Restore controlled state
      const restoredMake = d.vehicleMake || "";
      const restoredModel = d.vehicleModel || "";
      const isCustomMake = !!d.customMake;
      const isCustomModel = !!d.customModel;

      setCustomMake(isCustomMake);
      setCustomModel(isCustomModel);
      if (typeof d.vehicle_type === "string" && d.vehicle_type) {
        setBodyType(d.vehicle_type);
        markBodyTypeTouched(true);
      }

      if (isCustomMake) {
        setCustomMakeValue(d.customMakeValue || restoredMake);
        setVehicleMake(d.customMakeValue || restoredMake);
      } else {
        setVehicleMake(restoredMake);
      }

      if (isCustomModel || isCustomMake) {
        setCustomModelValue(d.customModelValue || restoredModel);
        setVehicleModel(d.customModelValue || restoredModel);
      } else {
        setVehicleModel(restoredModel);
      }

      // Restore uncontrolled form fields
      requestAnimationFrame(() => {
        if (!formRef.current) return;
        const fields = formRef.current.elements;
        const skipKeys = ["vehicleMake", "vehicleModel", "customMake", "customModel", "customMakeValue", "customModelValue", "vehicle_make", "vehicle_model", "vehicle_type", "pickup_company", "delivery_company"];
        for (const [key, val] of Object.entries(d)) {
          if (skipKeys.includes(key) || typeof val !== "string") continue;
          const el = fields.namedItem(key);
          if (el && "value" in el && !(el instanceof RadioNodeList)) (el as HTMLInputElement).value = val;
        }
        latestSaveDraft.current();
      });
      toast({ title: "Draft restored.", variant: "info" });
    }
    setShowDraftPrompt(false);
  };

  const handleDiscardDraft = () => {
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    draftTouched.current = false;
    if (dk) clearDraft(dk);
    setShowDraftPrompt(false);
  };

  // Debounced route calculation
  const triggerRouteCalc = useCallback((pickupPC: string, deliveryPC: string) => {
    // CAZ/ULEZ is a pure static-table lookup (no network call), so it's
    // updated synchronously here rather than debounced like the route call.
    const zones = new Map<string, number>();
    for (const pc of [pickupPC, deliveryPC]) {
      const zone = pc ? lookupCazZone(pc) : null;
      if (zone) zones.set(zone.name, zone.dailyCharge);
    }
    setCazRisk(
      zones.size > 0
        ? { zoneCount: zones.size, estimatedCost: Array.from(zones.values()).reduce((s, c) => s + c, 0) }
        : null,
    );

    const generation = ++routeGeneration.current;
    routePair.current = "";
    if (routeDebounce.current) clearTimeout(routeDebounce.current);
    setRouteResult(null);
    setRouteLoading(false);
    if (!mapsEnabled) return;
    if (!isValidUkPostcode(pickupPC) || !isValidUkPostcode(deliveryPC)) {
      setRouteResult(null);
      return;
    }
    setRouteLoading(true);
    routeDebounce.current = setTimeout(async () => {
      try {
        const result = await Promise.race([
          calculateRoute(pickupPC, deliveryPC),
          new Promise<RouteResult>((resolve) => setTimeout(() => resolve({ valid: false, distanceMiles: null, etaMinutes: null, error: "Route service did not respond. You can continue without a route estimate." }), ROUTE_TIMEOUT_MS)),
        ]);
        if (generation === routeGeneration.current) {
          routePair.current = JSON.stringify([pickupPC.trim(), deliveryPC.trim()]);
          setRouteResult(result);
        }
      } catch {
        if (generation === routeGeneration.current) setRouteResult(null);
      } finally {
        if (generation === routeGeneration.current) setRouteLoading(false);
      }
    }, 750);
  }, [mapsEnabled]);

  useEffect(() => {
    const generationRef = routeGeneration;
    const timerRef = routeDebounce;
    triggerRouteCalc(snapshot.pickup_postcode ?? "", snapshot.delivery_postcode ?? "");
    return () => {
      ++generationRef.current;
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [snapshot.pickup_postcode, snapshot.delivery_postcode, triggerRouteCalc]);

  const resetAddressLookup = useCallback((side: "pickup" | "delivery") => {
    ++addressRevision.current[side];
    if (side === "pickup") {
      setPickupSuggestions([]); setPickupLookupError(""); setPickupLookupLoading(false);
    } else {
      setDeliverySuggestions([]); setDeliveryLookupError(""); setDeliveryLookupLoading(false);
    }
  }, []);

  // Postcode lookup handler
  const handleFindAddress = useCallback(async (side: "pickup" | "delivery") => {
    if (!formRef.current) return;
    const fd = new FormData(formRef.current);
    const pc = (fd.get(`${side}_postcode`) as string || "").trim();
    if (!pc || !isValidUkPostcode(pc)) {
      toast({ title: "Enter a valid postcode to search.", variant: "destructive" });
      return;
    }
    const setLoading = side === "pickup" ? setPickupLookupLoading : setDeliveryLookupLoading;
    const setSuggestions = side === "pickup" ? setPickupSuggestions : setDeliverySuggestions;
    const setError = side === "pickup" ? setPickupLookupError : setDeliveryLookupError;
    const revision = ++addressRevision.current[side];
    setLoading(true);
    setError("");
    setSuggestions([]);
    try {
      const outcome = await lookupPostcodeDetailed(pc);
      if (revision !== addressRevision.current[side]) return;
      if (outcome.results.length > 0) setSuggestions(outcome.results);
      // Says what happened: no match, lookup limited, or lookup unreachable.
      setError(postcodeLookupMessage(outcome));
    } catch {
      if (revision === addressRevision.current[side]) setError("Couldn't fetch addresses. Please enter the address manually.");
    } finally {
      if (revision === addressRevision.current[side]) setLoading(false);
    }
  }, []);

  // The house number lives in Address Line 1 and the street in Line 2 when Google
  // gives us both. When it only gives a street, put the caret at the start of
  // Line 1 so the user can just type the number in front of it.
  const focusLine1AtStart = useCallback((side: "pickup" | "delivery") => {
    requestAnimationFrame(() => {
      const el = formRef.current?.elements.namedItem(`${side}_address_line1`) as HTMLInputElement | null;
      if (!el || typeof el.focus !== "function") return;
      const disclosure = el.closest("details");
      if (disclosure) disclosure.open = true;
      el.focus();
      try { el.setSelectionRange(0, 0); } catch { /* not a text input */ }
    });
  }, []);

  const handleSelectSuggestion = useCallback((side: "pickup" | "delivery", suggestion: AddressSuggestion) => {
    if (!formRef.current) return;
    const fields = formRef.current.elements;
    const setVal = (name: string, val: string) => {
      const el = fields.namedItem(name);
      if (el && "value" in el && !(el instanceof RadioNodeList)) {
        const inputEl = el as HTMLInputElement;
        const nativeInputValueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
        nativeInputValueSetter?.call(inputEl, val);
        inputEl.dispatchEvent(new Event("input", { bubbles: true }));
      }
    };

    // An area-only suggestion (no street) must not wipe a street the user already typed.
    if (suggestion.line1) {
      const parts = suggestion.line1.match(/^(\d+\w?)\s+(.+)$/);
      if (parts) {
        setVal(`${side}_address_line1`, parts[1]);
        setVal(`${side}_address_line2`, parts[2]);
      } else {
        setVal(`${side}_address_line1`, suggestion.line1);
        setVal(`${side}_address_line2`, "");
        focusLine1AtStart(side);
      }
    }
    setVal(`${side}_city`, suggestion.town);
    setVal(`${side}_postcode`, suggestion.postcode);

    if (side === "pickup") setPickupSuggestions([]);
    else setDeliverySuggestions([]);

    saveDraftFromForm();
  }, [saveDraftFromForm, focusLine1AtStart]);

  // Business search selection handler
  const handleBusinessSelect = useCallback(async (side: "pickup" | "delivery", result: BusinessResult, opts?: { focusNumber?: boolean }) => {
    if (!formRef.current) return;
    const fields = formRef.current.elements;
    const setVal = (name: string, val: string) => {
      const el = fields.namedItem(name);
      if (el && "value" in el && !(el instanceof RadioNodeList)) {
        const inputEl = el as HTMLInputElement;
        const nativeInputValueSetter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
        nativeInputValueSetter?.call(inputEl, val);
        inputEl.dispatchEvent(new Event("input", { bubbles: true }));
      }
    };

    const applyAddressFallback = () => {
      const parts = (result.address || "").split(",").map((p) => p.trim()).filter(Boolean);
      const postcodeMatch = result.address?.match(/\b[A-Z]{1,2}\d[A-Z\d]?\s*\d[A-Z]{2}\b/i);
      const fallbackLine1 = result.line1 || parts[0] || "";
      const fallbackCity = result.city || parts.find((p) => !postcodeMatch?.[0] || !p.includes(postcodeMatch[0])) || "";
      const fallbackPostcode = result.postcode || postcodeMatch?.[0]?.toUpperCase() || "";

      if (fallbackLine1) setVal(`${side}_address_line1`, fallbackLine1);
      if (fallbackCity) setVal(`${side}_city`, fallbackCity);
      if (fallbackPostcode) setVal(`${side}_postcode`, fallbackPostcode);
      if (result.phone) {
        const phoneEl = fields.namedItem(`${side}_contact_phone`) as HTMLInputElement | null;
        if (phoneEl && !phoneEl.value.trim()) setVal(`${side}_contact_phone`, result.phone);
      }


    };

    resetAddressLookup(side);
    const revision = addressRevision.current[side];
    const details = await getPlaceDetails(result.placeId);
    if (revision !== addressRevision.current[side] || !formRef.current) return;
    if (!details) {
      applyAddressFallback();
      saveDraftFromForm();
      return;
    }

    const addr = details.parsedAddress;

    if (addr.house && addr.street) {
      setVal(`${side}_address_line1`, addr.house);
      setVal(`${side}_address_line2`, addr.street);
    } else {
      setVal(`${side}_address_line1`, addr.line1);
      setVal(`${side}_address_line2`, "");
      // Street-only result from address search: let the user add the number.
      if (opts?.focusNumber && addr.line1) focusLine1AtStart(side);
    }

    if (addr.city) setVal(`${side}_city`, addr.city);
    if (addr.postcode) setVal(`${side}_postcode`, addr.postcode);

    if (details.phone) {
      const phoneEl = fields.namedItem(`${side}_contact_phone`) as HTMLInputElement | null;
      if (phoneEl && !phoneEl.value.trim()) {
        setVal(`${side}_contact_phone`, details.phone);
      }
    }

    saveDraftFromForm();
  }, [saveDraftFromForm, focusLine1AtStart, resetAddressLookup]);

  // Sync make/model + driver when editing once job is loaded
  useEffect(() => {
    if (isEdit && existingJob && !originalJob) {
      setOriginalJob(existingJob);
      const makeKnown = CAR_MAKES.includes(existingJob.vehicle_make);
      const modelKnown =
        makeKnown &&
        getModelsForMake(existingJob.vehicle_make).includes(
          existingJob.vehicle_model,
        );

      setVehicleMake(existingJob.vehicle_make);
      setVehicleModel(existingJob.vehicle_model);
      setBodyType(existingJob.vehicle_type ?? "");
      markBodyTypeTouched(!!existingJob.vehicle_type);
      setCustomMake(!makeKnown);
      setCustomModel(!modelKnown);

      if (!makeKnown) {
        setCustomMakeValue(existingJob.vehicle_make);
      }
      if (!modelKnown) {
        setCustomModelValue(existingJob.vehicle_model);
      }

      // Hydrate driver assignment
      if (existingJob.driver_id) {
        setSelectedDriverId(existingJob.driver_id);
        setSelectedDriverName(existingJob.driver_name ?? null);
      }

      // Hydrate client + pricing fields
      const ej = existingJob as {
        client_id?: string | null;
        total_price?: number | null;
        rate_per_mile?: number | null;
      };
      if (ej.client_id) setSelectedClientId(ej.client_id);
      if (typeof ej.total_price === "number") setAdminPriceInput(String(ej.total_price));
      if (typeof ej.rate_per_mile === "number") setRatePerMileInput(String(ej.rate_per_mile));
    }
  }, [isEdit, existingJob, originalJob]);

  const models = getModelsForMake(vehicleMake || "");

  // Compute effective make/model for submission
  const getEffectiveMake = (): string => customMake ? customMakeValue : vehicleMake;
  const getEffectiveModel = (): string => (customModel || customMake) ? customModelValue : vehicleModel;

  const effectiveMakeForBody = customMake ? customMakeValue : vehicleMake;
  const effectiveModelForBody = (customModel || customMake) ? customModelValue : vehicleModel;
  const suggestedBody = useMemo(
    () => inferBodyTypeFromModel(effectiveMakeForBody, effectiveModelForBody),
    [effectiveMakeForBody, effectiveModelForBody],
  );
  useEffect(() => {
    if (!bodyTypeTouchedRef.current) setBodyType(suggestedBody?.bodyType ?? "");
  }, [suggestedBody, bodyTypeTouched]);

  // ─────────────────────────────────────────────
  // Validation based on FormData (uncontrolled)
  // ─────────────────────────────────────────────

  const bookingValues = (values: Record<string, unknown>) => ({
    ...values,
    vehicle_make: getEffectiveMake(),
    vehicle_model: getEffectiveModel(),
    "job-total-price": adminPriceInput,
    "job-rate-per-mile": ratePerMileInput,
    "job-min-charge": minimumChargeInput,
  });
  const validationOptions = { isEdit, clientSelected: !!selectedClientId, oneOff: oneOffJob };
  const getBookingErrors = (values: Record<string, unknown>) => {
    const result = validateBooking(bookingValues(values), validationOptions);
    for (const control of Array.from(formRef.current?.elements ?? [])) {
      if (!(control instanceof HTMLInputElement || control instanceof HTMLSelectElement || control instanceof HTMLTextAreaElement)) continue;
      if (control.willValidate && !control.validity.valid && (control.name || control.id)) {
        const key = control.name || control.id;
        // A half-typed time reads as empty, so without this it would be dropped silently.
        result[key] ??= control.type === "time" ? "Finish the time, or clear it." : control.validationMessage || "Check this value.";
      }
    }
    return result;
  };
  const showErrors = (section: WorkspaceSection, fieldErrors: ErrorMap) => {
    setErrors(fieldErrors);
    changeView(section);
    if (!Object.keys(fieldErrors).length) return;
    requestAnimationFrame(() => {
      // Focus the first invalid field as it appears on the page, not in rule order.
      const controls = Array.from(formRef.current?.elements ?? []);
      const control = controls.find((el) => el instanceof HTMLElement && ((el as HTMLInputElement).name || el.id) in fieldErrors)
        ?? formRef.current?.elements.namedItem(Object.keys(fieldErrors)[0]);
      if (!(control instanceof HTMLElement)) {
        if (Desk) formRef.current?.querySelector(`[data-section="${section}"]`)?.scrollIntoView?.({ block: "start" });
        return;
      }
      let disclosure = control.closest("details");
      while (disclosure) { disclosure.open = true; disclosure = disclosure.parentElement?.closest("details") ?? null; }
      control.focus({ preventScroll: true });
      control.scrollIntoView?.({ block: "center", behavior: "auto" });
    });
  };
  const liveValues = () => Object.fromEntries(new FormData(formRef.current!));
  const routeFingerprint = () => {
    if (routeLoading) return "pending";
    return routeResult?.valid ? [routeResult.distanceMiles, routeResult.etaMinutes] : null;
  };
  const sectionSignature = (section: WorkspaceSection, values: Record<string, unknown>) => {
    const entries: [string, unknown][] = Object.entries(bookingValues(values)).filter(([key]) => sectionForField(key) === section);
    if (section === "vehicle") entries.push(["client", selectedClientId], ["oneOff", oneOffJob]);
    if (section === "operations") entries.push(["driver", selectedDriverId], ["driverName", selectedDriverName], ["pickup", values.pickup_postcode], ["delivery", values.delivery_postcode], ["client", selectedClientId], ["route", routeFingerprint()]);
    entries.sort(([a], [b]) => a.localeCompare(b));
    return JSON.stringify(entries);
  };
  const finalSignature = (values: Record<string, unknown>) => JSON.stringify([WORKSPACE_SECTIONS.map(({ id }) => sectionSignature(id, values)), lookupPresentation, linkedClient?.name, linkedClient?.company]);
  // A new booking walks every section once; an edit of a saved job only needs valid data,
  // so a one-field change can be saved without stepping through all four sections.
  const sectionDone = (id: WorkspaceSection, values: Record<string, unknown>, fieldErrors: ErrorMap) =>
    !Object.keys(errorsForSection(fieldErrors, id)).length && (isEdit || reviewed[id] === sectionSignature(id, values));
  const firstUnreviewed = (values: Record<string, unknown>, fieldErrors: ErrorMap) =>
    WORKSPACE_SECTIONS.find(({ id }) => !sectionDone(id, values, fieldErrors))?.id;
  const advance = () => {
    if (!formRef.current || savingRef.current) return;
    const values = liveValues();
    const fieldErrors = getBookingErrors(values);
    if (Desk) {
      // Every section is on screen at once, so they are all checked together.
      if (Object.keys(fieldErrors).length) {
        showErrors(WORKSPACE_SECTIONS.find(({ id }) => Object.keys(errorsForSection(fieldErrors, id)).length)?.id ?? "vehicle", fieldErrors);
        return;
      }
      if (routeLoading) return;
      setErrors({});
      setReviewed(Object.fromEntries(WORKSPACE_SECTIONS.map(({ id }) => [id, sectionSignature(id, values)])));
      changeView("review");
      return;
    }
    if (view === "overview" || view === "review") {
      const next = firstUnreviewed(values, fieldErrors);
      if (next) showErrors(next, errorsForSection(fieldErrors, next));
      else changeView("review");
      return;
    }
    if (view === "operations" && routeLoading) return;
    const currentErrors = errorsForSection(fieldErrors, view);
    if (Object.keys(currentErrors).length) {
      showErrors(view, currentErrors);
      return;
    }
    setErrors({});
    setReviewed(prev => ({ ...prev, [view]: sectionSignature(view, values) }));
    const index = WORKSPACE_SECTIONS.findIndex(({ id }) => id === view);
    const following = WORKSPACE_SECTIONS[index + 1]?.id;
    const remaining = WORKSPACE_SECTIONS.some(({ id }) => id !== view && !sectionDone(id, values, fieldErrors));
    // An edit with nothing else outstanding goes straight to the final review.
    changeView(isEdit && !remaining ? "review" : following ?? (remaining ? "overview" : "review"));
  };

  const getStr = (data: FormData, key: string): string => {
    const v = data.get(key);
    return (typeof v === "string" ? v : "").trim();
  };

  const routePayload = (data: FormData) => {
    const pickup = getStr(data, "pickup_postcode");
    const delivery = getStr(data, "delivery_postcode");
    if (routeResult?.valid && routePair.current === JSON.stringify([pickup, delivery])) {
      return { route_distance_miles: routeResult.distanceMiles, route_eta_minutes: routeResult.etaMinutes, maps_validated: true };
    }
    if (isEdit && existingJob && (pickup !== existingJob.pickup_postcode || delivery !== existingJob.delivery_postcode)) {
      return { route_distance_miles: null, route_eta_minutes: null, maps_validated: false };
    }
    return {};
  };
  const buildPayload = (data: FormData) => {
    return {
      external_job_number: getStr(data, "external_job_number") || null,
      job_source: resolveJobSourceForSave(getStr(data, "job_source"), existingJob?.job_source),
      vehicle_reg: getStr(data, "vehicle_reg").toUpperCase().replace(/\s+/g, " "),
      vehicle_make: getStr(data, "vehicle_make"),
      vehicle_model: getStr(data, "vehicle_model"),
      vehicle_colour: getStr(data, "vehicle_colour"),
      vehicle_year: getStr(data, "vehicle_year") || null,
      // Drives which damage-diagram template the inspection opens with.
      vehicle_type: getStr(data, "vehicle_type") || null,

      pickup_contact_name: getStr(data, "pickup_contact_name"),
      pickup_contact_phone: getStr(data, "pickup_contact_phone"),
      pickup_contact_email: getStr(data, "pickup_contact_email") || null,
      pickup_company: getStr(data, "pickup_company") || null,
      pickup_address_line1: getStr(data, "pickup_address_line1"),
      pickup_address_line2: getStr(data, "pickup_address_line2") || null,
      pickup_city: getStr(data, "pickup_city"),
      pickup_postcode: normalizeUkPostcode(getStr(data, "pickup_postcode")),
      pickup_notes: getStr(data, "pickup_notes") || null,

      delivery_contact_name: getStr(data, "delivery_contact_name"),
      delivery_contact_phone: getStr(data, "delivery_contact_phone"),
      delivery_contact_email: getStr(data, "delivery_contact_email") || null,
      delivery_company: getStr(data, "delivery_company") || null,
      delivery_address_line1: getStr(data, "delivery_address_line1"),
      delivery_address_line2: getStr(data, "delivery_address_line2") || null,
      delivery_city: getStr(data, "delivery_city"),
      delivery_postcode: normalizeUkPostcode(getStr(data, "delivery_postcode")),
      delivery_notes: getStr(data, "delivery_notes") || null,
      ...(() => {
        const caz = computeJobCaz(getStr(data, "pickup_postcode"), getStr(data, "delivery_postcode"));
        return { caz_ulez_flag: caz.flag, caz_ulez_cost: caz.cost };
      })(),

      job_date: getStr(data, "job_date") || null,
      pickup_time_from: getStr(data, "pickup_time_from") || null,
      earliest_delivery_date: getStr(data, "earliest_delivery_date") || null,
      // Driver assignment — canonical FK + display name
      driver_id: selectedDriverId ?? null,
      driver_name: selectedDriverName ?? null,
      ...routePayload(data),
      ...(canEditPricing ? {
        total_price: parseNumOrNull(adminPriceInput),
        rate_per_mile: parseNumOrNull(ratePerMileInput),
      } : {}),
    };

  };

  const clearSavedDraft = () => {
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    if (dk) clearDraft(dk);
  };

  const handleSubmit = async () => {
    if (!formRef.current || savingRef.current) return;
    if (view !== "review") { advance(); return; }
    if (isEdit && routeLoading) return;
    if (conflict) { setReviewConflict(true); return; }
    const data = new FormData(formRef.current);

    // Always set make/model from our controlled state
    data.set("vehicle_make", getEffectiveMake());
    data.set("vehicle_model", getEffectiveModel());

    const values = Object.fromEntries(data);
    const fieldErrors = getBookingErrors(values);
    const next = firstUnreviewed(values, fieldErrors);
    if (next) { showErrors(next, errorsForSection(fieldErrors, next)); return; }
    if (confirmedSignature !== finalSignature(values)) {
      toast({ title: "Confirm the final review before saving.", variant: "destructive" });
      return;
    }

    const payload = buildPayload(data);

    // Client linking writes the client_company/client_name/client_email
    // fields the invoice-prep eligibility matcher depends on (see
    // useInvoicePrepData.ts) — a silent failure here can make a job
    // permanently invisible under its correct client's "eligible to
    // invoice" list with no indication anything went wrong. Report it
    // distinctly from the main save outcome rather than swallowing it.
    const previousClientId =
      (existingJob as { client_id?: string | null } | undefined)?.client_id ?? null;
    const linkClientAndWarn = async (targetJobId: string) => {
      // Nothing chosen and nothing to clear. Clearing the picker on an
      // existing linked job unlinks it (linkJobToClient with null).
      if (!selectedClientId && !(isEdit && previousClientId)) return;
      try {
        const { linkJobToClient } = await import("@/lib/clientApi");
        await linkJobToClient(targetJobId, selectedClientId);
      } catch (err) {
        void logClientEvent("job_client_link_failed", "error", {
          jobId: targetJobId,
          message: String(err),
        });
        toast({
          title: "Client link failed",
          description: "The job was saved, but linking it to the selected client didn't take. Re-select the client and save again.",
          variant: "destructive",
        });
      }
    };

    // Both branches below use { replace: true }: the form's draft is gone
    // (cleared or now stale vs. the saved record) by the time we navigate,
    // so leaving this route on the history stack means the back button
    // would land the driver back on a blank/stale form instead of where
    // they came from.
    // Push-notify the assigned driver (fire-and-forget, best-effort): only
    // when this save actually put a (new) driver on the job.
    const driverNewlyAssigned =
      !!selectedDriverId &&
      selectedDriverId !== (existingJob?.driver_id ?? null);

    savingRef.current = true;
    setSavingBooking(true);
    try {
      if (isEdit && jobId) {
        if (originalJob?.id !== jobId) throw new BookingConflict();
        await updateMutation.mutateAsync({ jobId, input: payload, expectedUpdatedAt: originalJob.updated_at ?? null });
        await linkClientAndWarn(jobId);
        if (driverNewlyAssigned) notifyJobAssigned(jobId);
        const updRef = payload.external_job_number || jobId.slice(0, 8);
        toast({ title: `Job ${updRef} updated.` });
        hapticSuccess();
        await clearBackLayers();
        // Opened from the job itself: its own address knows where that was opened from.
        void navigate(backTarget.startsWith(`/jobs/${jobId}`) ? backTarget : withFrom(`/jobs/${jobId}`, searchParams), { replace: true });
      } else {
        const job = await createMutation.mutateAsync({ ...payload, client_id: selectedClientId, oneOffJob, finalReviewConfirmed: true });
        clearSavedDraft();
        if (driverNewlyAssigned) notifyJobAssigned(job.id);
        const newRef = job.external_job_number || job.id.slice(0, 8);
        toast({ title: `Job ${newRef} created.` });
        hapticSuccess();
        navigate(`/jobs/${job.id}`, { replace: true });
      }
    } catch (err) {
      if (err instanceof BookingConflict) {
        setConflict(true);
        setReviewConflict(true);
        setConfirmedSignature(null);
        toast({ title: "Booking not updated", description: err.message, variant: "destructive" });
        return;
      }
      if (err instanceof JobCreatedWithFollowupError) {
        clearSavedDraft();
        void logClientEvent("job_post_create_failed", "error", { jobId: err.jobId, message: err.causeMessage });
        toast({ title: "Job created; review pricing and details", description: "The job exists, but a follow-up operation failed. Edit the saved job instead of creating another.", variant: "destructive" });
        navigate(`/jobs/${err.jobId}`, { replace: true });
        return;
      }
      void logClientEvent("job_save_failed", "error", { message: String(err) });
      toast({ title: "Save failed. Please try again.", description: "Your booking has been kept. Check the required details and try again.", variant: "destructive" });
      hapticError();
    } finally {
      savingRef.current = false;
      setSavingBooking(false);
    }
  };

  const isMutating =
    savingBooking || createMutation.isPending || updateMutation.isPending;

  if (Desk && isEdit && !existingJob) return <Desk isEdit state={jobLoading ? "loading" : "failed"} retry={() => retryJob?.()} onLeave={() => navigate(backTarget)} />;

  if (isEdit && jobLoading && !existingJob) {
    return (
      <div className="min-h-dvh bg-background max-w-lg lg:max-w-3xl mx-auto">
        <FormSkeleton fields={6} />
      </div>
    );
  }

  if (isEdit && !existingJob) {
    return <div className="min-h-dvh bg-background max-w-lg mx-auto">
      <AppHeader title="Edit Job" showBack onBack={() => navigate(backTarget)} />
      <div className="p-4 space-y-3"><p role="alert">Could not load this job. No changes have been made.</p>
        <Button type="button" onClick={() => void retryJob?.()}>Try again</Button>
      </div>
    </div>;
  }

  if (isEdit && existingJob?.status === "cancelled") {
    return <div className="mx-auto max-w-lg space-y-4 p-5">
      <h1 className="text-xl font-semibold">Job cancelled</h1>
      <p>Customer charge £0. Reopen this job before editing the booking.</p>
      <Button onClick={() => navigate(`/jobs/${existingJob.id}`)}>Back to job</Button>
    </div>;
  }

  function setDvlaInputValue(name: string, value: string) {
    const el = formRef.current?.elements.namedItem(name);
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) return;
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set;
    setter?.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function readInput(name: string): string {
    const el = formRef.current?.elements.namedItem(name);
    return el instanceof HTMLInputElement ? el.value : "";
  }

  function setMakeModel(make: string, model: string) {
    const knownMake = catalogueMake(make);
    const knownModel = knownMake && model ? catalogueModel(knownMake, model) : undefined;
    setVehicleMake(knownMake ?? make);
    setCustomMake(!knownMake && !!make);
    setCustomMakeValue(knownMake ? "" : make);
    setVehicleModel(knownModel ?? model);
    setCustomModel(!!model && !knownModel);
    setCustomModelValue(knownModel ? "" : model);
  }

  /**
   * Fills make/model (DVSA model, DVLA-preferred make), colour and year from a
   * lookup. Fields the user set are kept unless `overwrite`; returns those kept.
   */
  function applyLookupResult(result: VehicleLookupResult, overwrite = false): AutofillField[] {
    const identity = resolveVehicleIdentity(result, result.registration ?? "");
    const current = { make: getEffectiveMake(), model: getEffectiveModel(), colour: readInput("vehicle_colour"), year: readInput("vehicle_year") };
    const { apply, kept } = planAutofill(identity, current, lookupAutofill.current, overwrite);
    if (apply.make !== undefined || apply.model !== undefined) setMakeModel(apply.make ?? current.make, apply.model ?? current.model);
    if (apply.colour !== undefined) setDvlaInputValue("vehicle_colour", apply.colour);
    if (apply.year !== undefined) setDvlaInputValue("vehicle_year", apply.year);
    lookupAutofill.current = { ...lookupAutofill.current, ...apply };
    saveDraftAfterRender();
    return kept;
  }

  /** Registration changed after a lookup: remove values that lookup filled and the
   *  user has not since changed, so another vehicle's identity is never saved. */
  function clearStaleLookup() {
    const filled = lookupAutofill.current;
    lookupAutofill.current = {};
    const same = (a: string, b?: string) => b !== undefined && a.trim().toUpperCase() === b.trim().toUpperCase();
    const makeOurs = same(getEffectiveMake(), filled.make) || (!getEffectiveMake() && filled.make !== undefined);
    const modelOurs = same(getEffectiveModel(), filled.model) || !getEffectiveModel();
    if (filled.make !== undefined && makeOurs && modelOurs) {
      setMakeModel("", "");
      setCustomMake(false); setCustomModel(false);
    }
    if (same(readInput("vehicle_colour"), filled.colour)) setDvlaInputValue("vehicle_colour", "");
    if (same(readInput("vehicle_year"), filled.year)) setDvlaInputValue("vehicle_year", "");
    saveDraftAfterRender();
  }

  const ErrorText = ({ field }: { field: string }) =>
    errors[field] ? (
      <p id={`${field}-error`} className="text-xs text-destructive mt-1">
        {errors[field]}
      </p>
    ) : null;

  /** id + label target + error wiring for one field. */
  const fieldA11y = (field: string) => ({
    id: field,
    "aria-invalid": errors[field] ? true : undefined,
    "aria-describedby": errors[field] ? `${field}-error` : undefined,
  });

  const currentErrors = getBookingErrors(snapshot);
  const complete = Object.fromEntries(WORKSPACE_SECTIONS.map(({ id }) => [
    id, sectionDone(id, snapshot, currentErrors),
  ])) as Record<WorkspaceSection, boolean>;
  const sectionCount = Object.values(complete).filter(Boolean).length;
  const nextIncomplete = WORKSPACE_SECTIONS.find(({ id }) => !complete[id]);
  const currentIndex = WORKSPACE_SECTIONS.findIndex(({ id }) => id === view);
  const nextSection = WORKSPACE_SECTIONS[currentIndex + 1];
  const backSection = WORKSPACE_SECTIONS[currentIndex - 1];
  const finalReady = !nextIncomplete && !conflict;
  const confirmed = finalReady && confirmedSignature === finalSignature(snapshot);
  const readyToSave = view === "review" && finalReady;
  const waitingForRoute = routeLoading && (view === "operations" || readyToSave);
  const getPrimaryLabel = () => {
    if (waitingForRoute) return "Calculating route…";
    if (readyToSave) return isEdit ? "Update Job" : "Create Job";
    if (view === "overview" || view === "review") return nextIncomplete ? `Review ${nextIncomplete.label}` : "Final review";
    if (isEdit && !nextIncomplete) return "Final review";
    return nextSection ? `Next · ${nextSection.label}` : "Review booking";
  };
  const primaryLabel = getPrimaryLabel();
  const addressSummary = (side: "pickup" | "delivery") => ({
    primary: [snapshot[side + "_address_line1"], snapshot[side + "_address_line2"], snapshot[side + "_city"], snapshot[side + "_postcode"] && normalizeUkPostcode(snapshot[side + "_postcode"])].filter(Boolean).join(", ") || "Add address",
    secondary: [snapshot[side + "_company"], snapshot[side + "_contact_name"], snapshot[side + "_contact_phone"]].filter(Boolean).join(" · ") || "Add contact",
  });
  const clientSummary = () => {
    if (oneOffJob) return "One-off job";
    return linkedClient ? [linkedClient.name, linkedClient.company].filter(Boolean).join(" · ") : selectedClientId ? "Client linked" : "Client not linked";
  };
  const routeSummary = () => {
    if (routeLoading) return "Calculating route…";
    if (!routeResult?.valid) return "Route distance unavailable";
    return [routeResult.distanceText ?? `${routeResult.distanceMiles} mi`, routeResult.durationText ?? `${routeResult.etaMinutes} min`].join(" · ");
  };
  const priceSummary = () => {
    if (!canEditPricing) return null;
    const amount = parseNumOrNull(adminPriceInput);
    if (!adminPriceInput.trim()) return "Job price not set";
    return amount === null ? `Job price £${adminPriceInput}` : `Job price ${GBP.format(amount)}`;
  };
  const getSummaries = () => ({
    vehicle: { primary: [snapshot.vehicle_reg?.trim().toUpperCase(), getEffectiveMake(), getEffectiveModel()].filter(Boolean).join(" · ") || "Add vehicle registration", secondary: [snapshot.vehicle_colour, snapshot.vehicle_year, clientSummary(), snapshot.job_source ? jobSourceOptions(existingJob?.job_source).find(o => o.value === snapshot.job_source)?.label : null].filter(Boolean).join(" · ") },
    pickup: { ...addressSummary("pickup"), secondary: [[dayLabel(snapshot.job_date) ?? "Add collection date", snapshot.pickup_time_from].filter(Boolean).join(" "), addressSummary("pickup").secondary].join(" · ") },
    delivery: addressSummary("delivery"),
    operations: { primary: routeSummary(), secondary: [selectedDriverName || "No driver assigned", priceSummary()].filter(Boolean).join(" · ") },
  });
  const summaries = getSummaries();
  const compliance = <CompactVehicleStatus result={lookupPresentation} registration={snapshot.vehicle_reg ?? ""} />;
  const reviewAddress = (side: "pickup" | "delivery"): [string, string | undefined][] => [
    ["Contact", snapshot[side + "_contact_name"]], ["Phone", snapshot[side + "_contact_phone"]],
    ["Email", snapshot[side + "_contact_email"]], ["Company", snapshot[side + "_company"]],
    ["Address", addressSummary(side).primary], ["Notes", snapshot[side + "_notes"]],
  ];
  const reviewDetails: React.ComponentProps<typeof BookingFinalReview>["details"] = {
    vehicle: [
      ["Client", clientSummary()], ["Source", jobSourceOptions(existingJob?.job_source).find(o => o.value === snapshot.job_source)?.label],
      ["Job number", snapshot.external_job_number || "Auto-generated"],
      ["Registration", snapshot.vehicle_reg], ["Make", getEffectiveMake()], ["Model", getEffectiveModel()],
      ["Colour", snapshot.vehicle_colour], ["Year", snapshot.vehicle_year], ["Body type", BODY_TYPE_LABELS[bodyType as keyof typeof BODY_TYPE_LABELS]],
    ],
    pickup: [["Collection date", dayLabel(snapshot.job_date) ? `${dayLabel(snapshot.job_date)} (${ukDate(snapshot.job_date)})` : undefined], ["Collection time", snapshot.pickup_time_from], ...reviewAddress("pickup")],
    delivery: [...reviewAddress("delivery"), ["Earliest delivery", ukDate(snapshot.earliest_delivery_date)]],
    operations: [
      ["Route", routeSummary()], ["Driver", selectedDriverName || "Unassigned — assign later"],
      ...(canEditPricing ? [
        ["Final job price", adminPriceInput.trim() ? `£${adminPriceInput}` : "Not set — price later"],
        ["Rate override", ratePerMileInput.trim() ? `£${ratePerMileInput}/mi` : "Client / organisation default"],
        ["Minimum estimate", minimumChargeInput.trim() ? `£${minimumChargeInput}` : "Client / organisation default"],
      ] as [string, string][] : []),
    ],
  };

  // The phone shows one section at a time. The wide screen shows them all until the last check.
  const hideSection = (id: WorkspaceSection) => Desk ? view === "review" : view !== id;

  const renderClient = () => (
          <div className="space-y-3">
            <h3 className="font-semibold text-lg">Client{!isEdit && " *"}</h3>
            <p className="text-xs text-muted-foreground">
              Links the job to the client's portal and their invoices.
            </p>
            {organisationError && <p className="text-xs text-destructive">Could not load your organisation. Refresh before selecting a client or driver.</p>}
            <div className="flex items-center gap-2">
              <ClientPickerCombobox
                className="flex-1 min-w-0"
                value={selectedClientId}
                orgId={bookingOrgId ?? null}
                disabled={isMutating || !bookingOrgId}
                onSelect={(id) => {
                  setSelectedClientId(id);
                  markEditDirty();
                  if (id) {
                    setOneOffJob(false);
                    setErrors((prev) => {
                      if (!prev.client) return prev;
                      const { client: _cleared, ...rest } = prev;
                      return rest;
                    });
                  }
                }}
              />
              <Button type="button" variant="outline" size="sm" className="h-10 shrink-0" onClick={() => setNewClientOpen(true)}>
                <Plus className="h-4 w-4 mr-1" /> New
              </Button>
            </div>
            {!isEdit && !selectedClientId && (
              <label className="flex items-center gap-2 text-sm cursor-pointer select-none">
                <Checkbox
                  checked={oneOffJob}
                  onCheckedChange={(v) => {
                    setOneOffJob(v === true);
                    if (v === true) {
                      setErrors((prev) => {
                        if (!prev.client) return prev;
                        const { client: _cleared, ...rest } = prev;
                        return rest;
                      });
                    }
                  }}
                />
                One-off job — no client profile (won't appear in any client portal)
              </label>
            )}
            {isEdit && !selectedClientId && (
              <p className="text-xs text-warning">
                Not linked to a client — this job won't appear in a client portal.
              </p>
            )}
            <ErrorText field="client" />
          </div>
  );

  const renderIdentityFields = () => (<>
            {/* Make — fully controlled */}
            <div>
              <Label htmlFor="vehicle_make" className="text-sm font-medium">Make *</Label>
              {customMake ? (
                <div className="flex gap-2 mt-1">
                  <Input
                    {...fieldA11y("vehicle_make")}
                    name="vehicle_make"
                    placeholder="Enter make"
                    value={customMakeValue}
                    onChange={(e) => {
                      setCustomMakeValue(e.target.value);
                      setVehicleMake(e.target.value);
                    }}
                  />
                  <Button
                    variant="outline"
                    size="icon"
                    type="button"
                    className="h-10 w-10 shrink-0"
                    aria-label="Choose make from list"
                    title="Choose from list"
                    onClick={() => {
                      setCustomMake(false);
                      setCustomMakeValue("");
                      setVehicleMake("");
                      setVehicleModel("");
                      setCustomModelValue("");
                    }}
                  >
                    <ListIcon aria-hidden="true" />
                  </Button>
                </div>
              ) : (
                <>
                  <select
                    {...fieldA11y("vehicle_make")}
                    name="vehicle_make"
                    value={vehicleMake}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v === "__other__") {
                        setCustomMake(true);
                        setVehicleMake("");
                        setCustomMakeValue("");
                        setVehicleModel("");
                        setCustomModelValue("");
                      } else {
                        setVehicleMake(v);
                        setVehicleModel("");
                        setCustomModel(false);
                        setCustomModelValue("");
                      }
                    }}
                    className={SELECT_CLASS}
                  >
                    <option value="">Select make</option>
                    {CAR_MAKES.map((m) => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                    <option value="__other__">Other…</option>
                  </select>
                </>
              )}
              <ErrorText field="vehicle_make" />
            </div>

            {/* Model — fully controlled */}
            <div>
              <Label htmlFor="vehicle_model" className="text-sm font-medium">
                Model *
              </Label>
              {customModel || customMake ? (
                <div className="flex gap-2 mt-1">
                  <Input
                    {...fieldA11y("vehicle_model")}
                    name="vehicle_model"
                    placeholder="Enter model"
                    value={customModelValue}
                    onChange={(e) => {
                      setCustomModelValue(e.target.value);
                      setVehicleModel(e.target.value);
                    }}
                  />
                  {!customMake && (
                    <Button
                      variant="outline"
                      size="icon"
                      type="button"
                      className="h-10 w-10 shrink-0"
                      aria-label="Choose model from list"
                      title="Choose from list"
                      onClick={() => {
                        setCustomModel(false);
                        setCustomModelValue("");
                        setVehicleModel("");
                      }}
                    >
                      <ListIcon aria-hidden="true" />
                    </Button>
                  )}
                </div>
              ) : (
                <>
                  <select
                    {...fieldA11y("vehicle_model")}
                    name="vehicle_model"
                    value={vehicleModel}
                    onChange={(e) => {
                      const v = e.target.value;
                      if (v === "__other__") {
                        setCustomModel(true);
                        setVehicleModel("");
                        setCustomModelValue("");
                      } else {
                        setVehicleModel(v);
                      }
                    }}
                    disabled={!vehicleMake}
                    className={SELECT_CLASS}
                  >
                    <option value="">
                      {vehicleMake ? "Select model" : "Select make first"}
                    </option>
                    {models.map((m) => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                    <option value="__other__">Other…</option>
                  </select>
                </>
              )}
              <ErrorText field="vehicle_model" />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <Label htmlFor="vehicle_colour" className="text-sm font-medium">
                  Colour *
                </Label>
                <Input
                  {...fieldA11y("vehicle_colour")}
                  name="vehicle_colour"
                  placeholder="e.g. Metallic Black"
                  defaultValue={
                    existingJob?.vehicle_colour ?? ""
                  }
                  className="mt-1"
                />
                <ErrorText field="vehicle_colour" />
              </div>
              <div>
                <Label htmlFor="vehicle_year" className="text-sm font-medium">
                  Year
                </Label>
                <Input
                  {...fieldA11y("vehicle_year")}
                  name="vehicle_year"
                  inputMode="numeric"
                  maxLength={4}
                  autoComplete="off"
                  placeholder="e.g. 2020"
                  defaultValue={existingJob?.vehicle_year ?? ""}
                  className="mt-1"
                />
                <ErrorText field="vehicle_year" />
              </div>
            </div>
  </>);

  const bodyTypeHint = () => {
    if (!bodyTypeTouched && suggestedBody) return `Suggested from ${effectiveMakeForBody} ${effectiveModelForBody}. Change it if this vehicle is different.`;
    if (bodyType) return "Picks the vehicle diagram used for damage recording.";
    if (effectiveModelForBody) return "This model comes in more than one shape. Choose it, or leave unset and the driver picks at inspection.";
    return "Fills in from the make and model, or choose it now.";
  };

  const renderVehicleSection = () => (
          <section hidden={hideSection("vehicle")} data-section="vehicle" className="space-y-5" aria-label="Booking and vehicle">
          {renderClient()}
          {/* VEHICLE DETAILS */}
          <div className="space-y-4">
            <h3 className="font-semibold text-lg">
              Vehicle Details
            </h3>

            {/* Source — which platform / channel the job came from */}
            <div>
              <Label htmlFor="job_source" className="text-sm font-medium">
                Source{isEdit ? "" : " *"}
              </Label>
              <select
                {...fieldA11y("job_source")}
                name="job_source"
                defaultValue={existingJob?.job_source ?? ""}
                className={SELECT_CLASS}
              >
                <option value="">{isEdit ? "Not recorded" : "Select source"}</option>
                {jobSourceOptions(existingJob?.job_source).map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
              <ErrorText field="job_source" />
            </div>

            {/* Registration + DVLA Lookup */}
            <JobVehicleLookup key={jobId ?? "new"} formRef={formRef} initialRegistration={existingJob?.vehicle_reg ?? ""} disabled={isMutating} onFound={applyLookupResult} onStale={clearStaleLookup} onPresentationChange={setLookupPresentation} identityErrors={Boolean(errors.vehicle_make || errors.vehicle_model || errors.vehicle_colour || errors.vehicle_year)} registrationError={!!errors.vehicle_reg} identityFields={renderIdentityFields()}>
              <ErrorText field="vehicle_reg" />
            </JobVehicleLookup>
            <div>
              <Label htmlFor="vehicle_type" className="text-sm font-medium">
                Body type
              </Label>
              <select
                id="vehicle_type"
                name="vehicle_type"
                value={bodyType}
                onChange={(e) => {
                  setBodyType(e.target.value);
                  markBodyTypeTouched(true);
                  saveDraftFromForm();
                }}
                className={SELECT_CLASS}
              >
                <option value="">Not set (driver chooses at inspection)</option>
                {BODY_TYPES.map((bt) => (
                  <option key={bt} value={bt}>{BODY_TYPE_LABELS[bt]}</option>
                ))}
                {existingJob?.vehicle_type && !isBodyType(existingJob.vehicle_type) && (
                  // keep an imported free-text value instead of silently replacing it
                  <option value={existingJob.vehicle_type}>{existingJob.vehicle_type} (as imported)</option>
                )}
              </select>
              <p className="mt-1 text-xs text-muted-foreground">
                {bodyTypeHint()}
              </p>
            </div>
          </div>

          <OptionalFields label="Job reference (optional)" populated={!!snapshot.external_job_number}>
            {/* Job Number */}
            <div>
              <Label htmlFor="external_job_number" className="text-sm font-medium">
                Job Number
              </Label>
              <Input
                {...fieldA11y("external_job_number")}
                name="external_job_number"
                placeholder="Auto-generated if left blank"
                defaultValue={
                  existingJob?.external_job_number ?? ""
                }
                className="mt-1"
              />
              <ErrorText field="external_job_number" />
            </div>

          </OptionalFields>
          </section>
  );

  // Both sections use the same controls, with separate field names and lookup state.
  // Calling the renderer twice keeps both sets of uncontrolled inputs mounted.
  const renderAddressSection = (side: "pickup" | "delivery") => {
    const isPickup = side === "pickup";
    const title = isPickup ? "Collection" : "Delivery";
    const lookup = isPickup
      ? { loading: pickupLookupLoading, error: pickupLookupError, suggestions: pickupSuggestions, clear: () => setPickupSuggestions([]) }
      : { loading: deliveryLookupLoading, error: deliveryLookupError, suggestions: deliverySuggestions, clear: () => setDeliverySuggestions([]) };
    return (
          <section hidden={hideSection(side)} data-section={side} aria-label={`${title} details`} className="space-y-4 min-w-0">
            <h3 className="font-semibold text-lg">{title}</h3>
            {isPickup && (
            <div>
              {/* Stacked on the narrowest phones, where a full date would not fit in half the width. */}
              <div className="grid gap-3 min-[360px]:grid-cols-2">
                <div className="min-w-0">
                  <Label htmlFor="job_date_text" className="text-sm font-medium">
                    Collection date{isEdit ? "" : " *"}
                  </Label>
                  <Input
                    {...fieldA11y("job_date")}
                    // The visible box needs an id that differs from the hidden field's name, or namedItem() finds both.
                    id="job_date_text"
                    name="job_date"
                    type="date"
                    defaultValue={existingJob?.job_date ?? ""}
                    className="mt-1 min-w-0 max-w-full w-full"
                  />
                  <ErrorText field="job_date" />
                </div>
                <div className="min-w-0">
                  <Label htmlFor="pickup_time_from" className="text-sm font-medium">
                    Collection time
                  </Label>
                  <Input
                    {...fieldA11y("pickup_time_from")}
                    id="pickup_time_from"
                    name="pickup_time_from"
                    type="time"
                    defaultValue={existingJob?.pickup_time_from?.slice(0, 5) ?? ""}
                    className="mt-1 block min-w-0 max-w-full w-full appearance-none tabular-nums"
                  />
                  <ErrorText field="pickup_time_from" />
                </div>
              </div>
              <p className="mt-1 text-xs text-muted-foreground">
                Sets the driver's job order. The job isn't flagged as stale before this day. Leave the time empty if none is agreed.
              </p>
              {!isEdit && snapshot.job_date && snapshot.job_date < ukToday() && (
                <p className="mt-1 text-xs text-warning">This date is in the past. Check it before saving.</p>
              )}
            </div>
            )}
            <div className="rounded-xl border bg-card p-3 space-y-3">
              <h4 className="font-semibold text-sm">Find address</h4>
              <p className="text-xs text-muted-foreground">Search a business, street or postcode, or enter the address below.</p>
            <div>
              <Label htmlFor={`${side}_company`} className="text-sm font-medium">
                Company
              </Label>
              <BusinessSearchInput
                name={`${side}_company`}
                id={`${side}_company`}
                defaultValue={existingJob?.[`${side}_company`] ?? restoredCompany[side] ?? ""}
                postcode={(() => {
                  if (!formRef.current) return undefined;
                  return (new FormData(formRef.current).get(`${side}_postcode`) as string) || undefined;
                })()}
                onSelect={(r) => handleBusinessSelect(side, r)}
                className="mt-1"
              />
            </div>
            <div>
              <Label htmlFor={`${side}_address_search`} className="text-sm font-medium">
                Search address
              </Label>
              <AddressSearchInput
                id={`${side}_address_search`}
                className="mt-1"
                onSelect={(p) =>
                  handleBusinessSelect(side, { placeId: p.placeId, name: p.main, address: p.text, types: [] }, { focusNumber: true })
                }
              />
            </div>
              <div>
                <Label htmlFor={`${side}_postcode`} className="text-sm font-medium">
                  Postcode *
                </Label>
                <Input
                  {...fieldA11y(`${side}_postcode`)}
                  name={`${side}_postcode`}
                  defaultValue={
                    existingJob?.[`${side}_postcode`] ?? ""
                  }
                  placeholder="e.g. LS1 4AP"
                  autoCapitalize="characters"
                  autoComplete="off"
                  autoCorrect="off"
                  spellCheck={false}
                  enterKeyHint="search"
                  className="mt-1 uppercase placeholder:normal-case"
                  onChange={() => resetAddressLookup(side)}
                  // Enter looks the postcode up instead of submitting the step.
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void handleFindAddress(side); } }}
                />
                <ErrorText field={`${side}_postcode`} />
              </div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full"
              disabled={lookup.loading}
              onClick={() => handleFindAddress(side)}
            >
              {lookup.loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Search className="h-4 w-4 mr-2" />}
              Find Address
            </Button>
            {lookup.error && (
              <p className="text-xs text-muted-foreground">{lookup.error}</p>
            )}
            {lookup.suggestions.length > 0 && (
              <div className="border border-border rounded-md bg-popover shadow-md max-h-48 overflow-y-auto">
                {lookup.suggestions.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="w-full text-left px-3 py-2 text-sm hover:bg-accent hover:text-accent-foreground border-b border-border last:border-b-0"
                    onClick={() => handleSelectSuggestion(side, s)}
                  >
                    {s.label}
                  </button>
                ))}
                <button
                  type="button"
                  className="w-full text-left px-3 py-2 text-xs text-muted-foreground hover:bg-accent"
                  onClick={() => {
                    lookup.clear();
                    const field = formRef.current?.elements.namedItem(`${side}_address_line1`);
                    if (field instanceof HTMLElement) {
                      const disclosure = field.closest("details");
                      if (disclosure) disclosure.open = true;
                      requestAnimationFrame(() => field.focus());
                    }
                  }}
                >
                  Can't find it? Enter address manually instead.
                </button>
              </div>
            )}
              <OptionalFields label="Enter or edit address manually" populated={!!(snapshot[`${side}_address_line1`] || snapshot[`${side}_address_line2`] || snapshot[`${side}_city`])} forceOpen={!!(lookup.error || errors[`${side}_address_line1`] || errors[`${side}_city`])}>

            <div>
              <Label htmlFor={`${side}_address_line1`} className="text-sm font-medium">
                Address Line 1 *
              </Label>
              <Input
                {...fieldA11y(`${side}_address_line1`)}
                name={`${side}_address_line1`}
                defaultValue={
                  existingJob?.[`${side}_address_line1`] ?? ""
                }
                className="mt-1"
              />
              <ErrorText field={`${side}_address_line1`} />
            </div>
            <div>
              <Label htmlFor={`${side}_address_line2`} className="text-sm font-medium">
                Address Line 2
              </Label>
              <Input
                {...fieldA11y(`${side}_address_line2`)}
                name={`${side}_address_line2`}
                defaultValue={
                  existingJob?.[`${side}_address_line2`] ?? ""
                }
                className="mt-1"
              />
            </div>
              <div>
                <Label htmlFor={`${side}_city`} className="text-sm font-medium">
                  City *
                </Label>
                <Input
                  {...fieldA11y(`${side}_city`)}
                  name={`${side}_city`}
                  defaultValue={
                    existingJob?.[`${side}_city`] ?? ""
                  }
                  className="mt-1"
                />
                <ErrorText field={`${side}_city`} />
              </div>
              </OptionalFields>
            <AddressCheck formRef={formRef} side={side} />
            </div>
            <div className="rounded-xl border bg-card p-3 space-y-3">
              <h4 className="font-semibold text-sm">Contact details</h4>
            <div>
              <Label htmlFor={`${side}_contact_name`} className="text-sm font-medium">
                Contact Name *
              </Label>
              <Input
                {...fieldA11y(`${side}_contact_name`)}
                name={`${side}_contact_name`}
                // The contact is a third party: keep the browser from filling in the admin's own details.
                autoComplete="off"
                defaultValue={
                  existingJob?.[`${side}_contact_name`] ?? ""
                }
                className="mt-1"
              />
              <ErrorText field={`${side}_contact_name`} />
            </div>
            <div>
              <Label htmlFor={`${side}_contact_phone`} className="text-sm font-medium">
                Phone *
              </Label>
              <Input
                {...fieldA11y(`${side}_contact_phone`)}
                name={`${side}_contact_phone`}
                type="tel"
                inputMode="tel"
                autoComplete="off"
                defaultValue={
                  existingJob?.[`${side}_contact_phone`] ?? ""
                }
                className="mt-1"
              />
              <ErrorText field={`${side}_contact_phone`} />
            </div>
            </div>
            <OptionalFields label="Additional details (optional)" populated={!!(snapshot[`${side}_contact_email`] || snapshot[`${side}_notes`])} forceOpen={!!errors[`${side}_contact_email`]}>
            <div>
              <Label htmlFor={`${side}_contact_email`} className="text-sm font-medium">
                Email
              </Label>
              <Input
                {...fieldA11y(`${side}_contact_email`)}
                type="email"
                inputMode="email"
                autoComplete="off"
                autoCapitalize="none"
                name={`${side}_contact_email`}
                defaultValue={
                  existingJob?.[`${side}_contact_email`] ?? ""
                }
                className="mt-1"
              />
              <ErrorText field={`${side}_contact_email`} />
            </div>
            <div>
              <Label htmlFor={`${side}_notes`} className="text-sm font-medium">
                {isPickup ? "Pickup Notes" : "Delivery Notes"}
              </Label>
              <Textarea
                id={`${side}_notes`}
                name={`${side}_notes`}
                defaultValue={existingJob?.[`${side}_notes`] ?? ""}
                className="mt-1"
              />
            </div>
            </OptionalFields>
            {!isPickup && (
            <div>
              <Label htmlFor="earliest_delivery_date_text" className="text-sm font-medium">
                Earliest Delivery Date
              </Label>
              <Input
                {...fieldA11y("earliest_delivery_date")}
                // The visible box needs an id that differs from the hidden field's name, or namedItem() finds both.
                id="earliest_delivery_date_text"
                name="earliest_delivery_date"
                type="date"
                defaultValue={
                  existingJob?.earliest_delivery_date ?? ""
                }
                className="mt-1 min-w-0 max-w-full w-full"
              />
              {!isEdit && snapshot.earliest_delivery_date && snapshot.earliest_delivery_date < ukToday() && (
                <p className="mt-1 text-xs text-warning">This date is in the past. Check it before saving.</p>
              )}
            </div>
            )}
          </section>
    );
  };

  const renderRouteResult = () => {
    if (routeLoading) return (
      <div className="flex items-center gap-2 text-sm text-muted-foreground">
        <Loader2 className="h-4 w-4 animate-spin" /> Calculating route…
      </div>
    );
    if (routeResult?.valid) return (
      <div className="flex gap-4">
        <Badge variant="outline" className="text-sm">
          <MapPin className="h-3 w-3 mr-1" /> {routeResult.distanceText ?? `${routeResult.distanceMiles} mi`}
        </Badge>
        <Badge variant="outline" className="text-sm">
          🕐 {routeResult.durationText ?? `${routeResult.etaMinutes} min`}
        </Badge>
      </div>
    );
    return <p className="text-xs text-destructive">{routeResult?.error || "No route found"}</p>;
  };

  const renderDriver = () => (
          <div className="space-y-4">
            <h3 className="font-semibold text-lg">Driver Assignment</h3>
            <div>
              <Label htmlFor="driver-picker" className="text-sm font-medium">Assign Driver</Label>
              <Popover open={driverPickerOpen} onOpenChange={setDriverPickerOpen}>
                <PopoverTrigger asChild>
                  <Button
                    id="driver-picker"
                    type="button"
                    variant="outline"
                    role="combobox"
                    aria-expanded={driverPickerOpen}
                    className="w-full justify-between mt-1 font-normal hover:bg-muted hover:text-foreground data-[state=open]:bg-muted"
                    title={selectedDriverName ?? undefined}
                  >
                    {selectedDriverName ? (
                      <span className="flex min-w-0 items-center gap-1.5">
                        <UserCheck className="h-3.5 w-3.5 shrink-0 text-primary" />
                        <span className="truncate">{selectedDriverName}</span>
                      </span>
                    ) : (
                      <span className="text-muted-foreground">No driver assigned</span>
                    )}
                    <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
                  </Button>
                </PopoverTrigger>
                <PopoverContent className="w-[var(--radix-popover-trigger-width)] p-0" align="start">
                  <div className="p-2 border-b border-border">
                    <div className="relative">
                      <Search className="absolute left-2 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
                      <Input
                        placeholder="Search name, phone or trade plate"
                        aria-label="Search drivers"
                        className="pl-7 h-10 text-base sm:text-sm"
                        value={driverSearch}
                        onChange={(e) => setDriverSearch(e.target.value)}
                        autoFocus
                      />
                    </div>
                  </div>
                  <div className="max-h-[min(50vh,320px)] overflow-y-auto overscroll-contain">
                    {selectedDriverId && (
                      <button
                        type="button"
                        className="w-full flex min-h-11 items-center gap-2 px-3 py-2 text-left text-sm hover:bg-muted/60 text-destructive border-b border-border"
                        onClick={() => {
                          markEditDirty();
                          setSelectedDriverId(null);
                          setSelectedDriverName(null);
                          setDriverPickerOpen(false);
                          setDriverSearch("");
                        }}
                      >
                        <X className="h-3 w-3" /> Remove driver
                      </button>
                    )}
                    {filteredDrivers.length === 0 ? (
                      <p className="text-sm text-muted-foreground text-center py-4">{driverSearch.trim() ? `No active drivers match “${driverSearch.trim()}”.` : "No active drivers found."}</p>
                    ) : (
                      filteredDrivers.map((d) => {
                        const label = d.display_name || d.full_name;
                        const isSelected = d.id === selectedDriverId;
                        return (
                          <button
                            type="button"
                            key={d.id}
                            className={`w-full flex min-h-11 items-center justify-between px-3 py-2 text-left text-sm transition-colors ${
                              isSelected ? "bg-primary/10 font-medium" : "hover:bg-muted/60"
                            }`}
                            onClick={() => {
                              markEditDirty();
                              setSelectedDriverId(d.id);
                              setSelectedDriverName(label);
                              setDriverPickerOpen(false);
                              setDriverSearch("");
                            }}
                          >
                            <div className="flex min-w-0 flex-col">
                              <span className="text-foreground break-words">{label}</span>
                              <span className="text-xs text-muted-foreground">
                                {[d.phone, d.trade_plate_number].filter(Boolean).join(" • ")}
                              </span>
                            </div>
                            {isSelected && <UserCheck className="h-3.5 w-3.5 text-primary shrink-0" />}
                          </button>
                        );
                      })
                    )}
                  </div>
                </PopoverContent>
              </Popover>
            </div>
          </div>
  );

  const renderOperationsSection = () => (
          <section hidden={hideSection("operations")} data-section="operations" aria-label="Route, price and driver" className="space-y-4 min-w-0">
          <h3 className="font-semibold text-lg">Route, price &amp; driver</h3>
          {(!mapsEnabled || (!routeLoading && !routeResult)) && <div className="rounded-xl border bg-card p-3 text-sm"><p className="font-semibold">Route estimate</p><p className="text-muted-foreground mt-1">{mapsEnabled ? "Route distance unavailable. Complete collection and delivery postcodes to calculate a route." : "Route estimates are turned off for your organisation. Enter the price manually."}</p></div>}
          {/* Route estimate (Maps) */}
          {mapsEnabled && (routeLoading || routeResult) && (
            <div className="rounded-lg border border-border p-4 space-y-2">
              <h3 className="font-semibold text-sm flex items-center gap-2">
                <Navigation className="h-4 w-4 text-primary" /> Route Estimate
              </h3>
              {renderRouteResult()}
            </div>
          )}

          {/* Admin-only pricing controls */}
          {canEditPricing && (
            <SectionCard className="p-4 space-y-3">
              <SectionHeader
                icon={<PoundSterling className="h-4 w-4" />}
                eyebrow="Pricing"
                title="Job price"
                adminOnly
                right={<StatusPill tone={adminPriceInput.trim() ? "success" : "neutral"}>{adminPriceInput.trim() ? "Manual" : "Not set"}</StatusPill>}
              />
              <AdvisoryNote>
                Invoices use the saved final job price.
              </AdvisoryNote>
              <div className="space-y-3">
                <div>
                  <Label htmlFor="job-total-price" className="text-xs">Job price £ (final)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    min={0}
                    inputMode="decimal"
                    onWheel={blurOnWheel}
                    {...fieldA11y("job-total-price")}
                    value={adminPriceInput}
                    onChange={(e) => setAdminPriceInput(e.target.value)}
                    placeholder="e.g. 250.00"
                  />
                  <ErrorText field="job-total-price" />
                </div>
                <OptionalFields label="Rate overrides (optional)" populated={!!(ratePerMileInput || minimumChargeInput)} forceOpen={!!(errors["job-rate-per-mile"] || errors["job-min-charge"])}>
                  <p className="text-xs text-muted-foreground">Leave blank to use the client rate card or organisation defaults. The minimum charge is for this estimate only.</p>
                <div>
                  <Label htmlFor="job-rate-per-mile" className="text-xs">Rate £/mile (override)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    min={0}
                    inputMode="decimal"
                    onWheel={blurOnWheel}
                    {...fieldA11y("job-rate-per-mile")}
                    value={ratePerMileInput}
                    onChange={(e) => setRatePerMileInput(e.target.value)}
                    placeholder="defaults to client/org"
                  />
                  <ErrorText field="job-rate-per-mile" />
                </div>
                <div>
                  <Label htmlFor="job-min-charge" className="text-xs">Min charge £ (estimate only)</Label>
                  <Input
                    type="number"
                    step="0.01"
                    min={0}
                    inputMode="decimal"
                    onWheel={blurOnWheel}
                    {...fieldA11y("job-min-charge")}
                    value={minimumChargeInput}
                    onChange={(e) => setMinimumChargeInput(e.target.value)}
                    placeholder="defaults to client/org"
                  />
                  <ErrorText field="job-min-charge" />
                </div>
                </OptionalFields>
              </div>
            </SectionCard>
          )}

          {/* Pricing Suggestion (admin advisory only) */}
          <PricingSuggestionPanel
            compact
            jobId={isEdit ? jobId ?? null : null}
            orgId={(existingJob as { org_id?: string } | undefined)?.org_id ?? null}
            clientId={selectedClientId ?? (existingJob as { client_id?: string | null } | undefined)?.client_id ?? null}
            currentTotalPrice={parseNumOrNull(adminPriceInput)}
            inputs={{
              routeMiles: routeResult?.valid ? routeResult.distanceMiles : null,
              urgency: "standard",
              ratePerMileOverride: parseNumOrNull(ratePerMileInput),
              minimumChargeOverride: parseNumOrNull(minimumChargeInput),
              cazRisk,
            }}
            onAccepted={(p) => setAdminPriceInput(String(p))}
          />

          {renderDriver()}
          </section>
  );

  const renderDialogs = () => (<>
      <AlertDialog open={reviewConflict} onOpenChange={setReviewConflict}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Booking changed</AlertDialogTitle>
            <AlertDialogDescription>Your update was blocked. Keep your edits for comparison or discard them and review the latest booking.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={reloading}>Keep my edits</AlertDialogCancel>
            <Button type="button" disabled={reloading} onClick={() => void reloadEdit()}>{reloading ? "Loading…" : "Discard edits and reload"}</Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {/* Draft restore prompt */}
      <Dialog open={showDraftPrompt} onOpenChange={setShowDraftPrompt}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Resume draft?</DialogTitle>
          </DialogHeader>
          <p className="text-sm text-muted-foreground">You have an unsaved job form from a previous session. Would you like to restore it?</p>
          <div className="flex gap-2 justify-end pt-2">
            <Button type="button" variant="outline" onClick={handleDiscardDraft}>Discard</Button>
            <Button type="button" onClick={handleRestoreDraft}>Restore Draft</Button>
          </div>
        </DialogContent>
      </Dialog>

      <AlertDialog open={leaveConfirmOpen} onOpenChange={setLeaveConfirmOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Discard unsaved changes?</AlertDialogTitle>
            <AlertDialogDescription>Your changes to this job have not been saved.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep editing</AlertDialogCancel>
            <AlertDialogAction className="bg-destructive text-destructive-foreground hover:bg-destructive/90" onClick={() => { void clearBackLayers().then(() => navigate(leaveTo.current ?? backTarget, { replace: true })); }}>Discard changes</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
  </>);

  // Outside the job <form>: React bubbles a portalled dialog's submit
  // event to its React ancestors, so inside it the client form's
  // submit would also submit the job.
  const renderNewClient = () => (
        <ClientFormModal
          open={newClientOpen}
          onOpenChange={setNewClientOpen}
          onCreated={(c) => {
            setSelectedClientId(c.id);
            markEditDirty();
            setOneOffJob(false);
            setErrors((prev) => {
              if (!prev.client) return prev;
              const { client: _cleared, ...rest } = prev;
              return rest;
            });
          }}
        />
  );

  const renderWorkspace = () => (
    <div className="min-h-dvh bg-background pb-36">
      {renderDialogs()}

      <div className="sticky top-0 z-40 [@media(max-height:500px)]:static">
        <AppHeader title={isEdit ? "Edit Job" : "New Job"} subtitle="Booking workspace" showBack onBack={leaveBooking}>
          <Button type="button" size="sm" variant={view === "overview" ? "secondary" : "outline"} onClick={() => changeView("overview")}>Overview</Button>
        </AppHeader>
        <WorkspaceNav view={view} onChange={changeView} complete={complete} confirmed={confirmed} />
      </div>
      <div className="p-4 space-y-4 max-w-lg lg:max-w-3xl mx-auto">
        <form
          ref={formRef}
          className="space-y-4 min-w-0 [&_:is(input,select,textarea)]:scroll-mt-40 [&_:is(input,select,textarea)]:scroll-mb-44"
          onChange={() => { saveDraftFromForm(); markEditDirty(); }}
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void handleSubmit();
          }}
        >
          {conflict && <div role="alert" className="space-y-2 rounded-xl border p-3 text-sm">
            <p>This booking changed. Your edits are still here. Reloading discards them and opens the latest booking.</p>
            <Button type="button" className="min-h-11" variant="outline" onClick={() => setReviewConflict(true)}>Review conflict</Button>
          </div>}
          {view === "review" && originalJob && <ScheduleChanges original={originalJob} values={snapshot} driver={selectedDriverId} name={selectedDriverName} />}
          {(view === "overview" || view === "review") && <BookingGaps errors={currentErrors} focus={showErrors} />}
          {view === "review" && <BookingFinalReview details={reviewDetails} vehicleStatus={compliance} ready={finalReady} confirmed={confirmed} onConfirm={checked => setConfirmedSignature(checked && finalReady ? finalSignature(liveValues()) : null)} onEdit={changeView} isEdit={isEdit} />}
          {view === "overview" && <WorkspaceOverview summaries={summaries} complete={complete} onChange={changeView} vehicleStatus={compliance} />}
          {view !== "overview" && view !== "review" && view !== "vehicle" && lookupPresentation && <div className="rounded-xl border bg-card p-3">{compliance}<Button type="button" variant="ghost" size="sm" onClick={() => changeView("vehicle")} className="mt-1 text-primary">View vehicle checks</Button></div>}
          {renderVehicleSection()}
          {renderAddressSection("pickup")}
          {renderAddressSection("delivery")}
          {renderOperationsSection()}
          <div className="fixed inset-x-0 bottom-0 z-40 border-t bg-card shadow-lg [@media(max-height:500px)]:static [@media(max-height:500px)]:rounded-xl pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <div className="mx-auto max-w-3xl px-4 pt-2 space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-muted-foreground" aria-live="polite">
                <span>{sectionCount} of 4 sections {isEdit ? "complete" : "reviewed"}</span>
                {!isEdit && <Button type="button" size="sm" variant="ghost" className="text-primary" disabled={isMutating || showDraftPrompt} onClick={saveDraftAndExit}>Save as draft</Button>}
                {Object.keys(errors).length > 0 && <span className="text-destructive">Review highlighted fields</span>}
              </div>
              <div className="h-1 rounded-full bg-muted overflow-hidden"><div className="h-full bg-primary transition-all" style={{ width: `${(sectionCount + Number(confirmed)) * 20}%` }} /></div>
              <div className="flex gap-2">
                {(backSection || view === "overview" || view === "review") && <Button type="button" variant="outline" size="lg" className="min-h-12 shrink-0 px-4" disabled={isMutating} aria-label="Back" onClick={() => changeView(backSection?.id ?? "operations")}><ArrowLeft className="h-4 w-4" /><span className="hidden min-[380px]:inline">Back</span></Button>}
                <Button className="flex-1 min-w-0 min-h-12" size="lg" type={readyToSave ? "submit" : "button"} disabled={isMutating || waitingForRoute || (view === "review" && conflict) || (readyToSave && !confirmed)} onClick={readyToSave ? undefined : advance}>
                  {isMutating && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
                  <span className="truncate">{primaryLabel}</span>{!readyToSave && <ArrowRight className="ml-1 h-4 w-4" />}
                </Button>
              </div>
            </div>
          </div>
        </form>
        {renderNewClient()}
      </div>
    </div>
  );

  if (!Desk) return renderWorkspace();

  const problems = Object.fromEntries(WORKSPACE_SECTIONS.map(({ id }) => [id, Object.values(errorsForSection(currentErrors, id))])) as Record<WorkspaceSection, string[]>;
  return (
    <Desk isEdit={isEdit} state="ready" retry={() => retryJob?.()} onLeave={leaveBooking} ready={{
      registration: (snapshot.vehicle_reg ?? "").trim().toUpperCase(),
      reviewing: view === "review",
      form: (
        <form ref={formRef} className="job-desk" onChange={() => { saveDraftFromForm(); markEditDirty(); }} noValidate onSubmit={(e) => { e.preventDefault(); advance(); }}>
          {renderVehicleSection()}
          {renderAddressSection("pickup")}
          {renderAddressSection("delivery")}
          {renderOperationsSection()}
        </form>
      ),
      dialogs: <>{renderDialogs()}{renderNewClient()}</>,
      details: reviewDetails, compliance, problems,
      route: routeSummary(), driver: selectedDriverName, price: priceSummary(), client: clientSummary(),
      busy: isMutating || showDraftPrompt, routeLoading,
      confirmed, onConfirm: (checked) => setConfirmedSignature(checked && finalReady ? finalSignature(liveValues()) : null),
      onCheck: advance, onSave: () => void handleSubmit(), onSaveDraft: saveDraftAndExit,
      onOpen: (section) => {
        const found = errorsForSection(getBookingErrors(liveValues()), section);
        showErrors(section, found);
        if (!Object.keys(found).length) requestAnimationFrame(() => formRef.current?.querySelector(`[data-section="${section}"]`)?.scrollIntoView?.({ block: "start" }));
      },
    }} />
  );
};
