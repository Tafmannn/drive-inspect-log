// src/pages/JobForm.tsx
import { useEffect, useRef, useState, useCallback, useMemo, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { resolveBackTarget } from "@/lib/navigationUtils";
import { AppHeader } from "@/components/AppHeader";
import { FormSkeleton } from "@/components/skeletons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { UKPlate } from "@/components/UKPlate";
import { VehicleComplianceSummary } from "@/features/jobs/components/VehicleComplianceCard";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
// Native select used instead of Radix Select to avoid BubbleSelect DOM crash
import { useCreateJob, useUpdateJob, useJob } from "@/hooks/useJobs";
import { toast } from "@/hooks/use-toast";
import { Loader2, MapPin, Navigation, Search, UserCheck, ChevronsUpDown, X } from "lucide-react";
import { CAR_MAKES, getModelsForMake } from "@/lib/carData";
import { isValidUkPostcode, calculateRoute, type RouteResult } from "@/lib/mapsApi";
import { computeJobCaz, lookupCazZone } from "@/lib/cazLookup";
import { jobSourceOptions, resolveJobSourceForSave } from "@/lib/jobSource";
import type { VehicleLookupResult } from "@/lib/vehicleLookupApi";
import { JobVehicleLookup } from "@/features/jobs/components/JobVehicleLookup";
import { isFeatureEnabled } from "@/lib/featureFlags";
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
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { ClientPickerCombobox } from "@/features/clients/components/ClientPickerCombobox";
import { ClientFormModal } from "@/features/clients/components/ClientFormModal";
import { Checkbox } from "@/components/ui/checkbox";
import { PricingSuggestionPanel } from "@/components/PricingSuggestionPanel";
import { useAuth } from "@/context/AuthContext";
import { SectionCard, SectionHeader, AdvisoryNote, StatusPill } from "@/components/ui-kit";
import { PoundSterling, Plus, Building2, CarFront, Route, CalendarDays, ChevronDown, CheckCircle2, ArrowRight, Clock } from "lucide-react";
import { BODY_TYPES, BODY_TYPE_LABELS, isBodyType } from "@/features/damage/bodyTypes";
import { inferBodyTypeFromModel } from "@/features/damage/bodyTypeFromModel";
type ErrorMap = Record<string, string>;
type BookingSection = "booking" | "vehicle" | "journey" | "pricing" | "dispatch";
const requiredVehicle = ["vehicle_reg", "vehicle_make", "vehicle_model", "vehicle_colour"];
const requiredJourney = ["pickup_contact_name", "pickup_contact_phone", "pickup_address_line1", "pickup_city", "pickup_postcode", "delivery_contact_name", "delivery_contact_phone", "delivery_address_line1", "delivery_city", "delivery_postcode"];
function sectionForField(field: string): BookingSection {
  if (field.startsWith("pickup_") || field.startsWith("delivery_")) return "journey";
  if (field.startsWith("vehicle_")) return "vehicle";
  if (field === "earliest_delivery_date") return "dispatch";
  if (field.startsWith("job-")) return "pricing";
  return "booking";
}
function BookingPanel({ id, number, title, icon, summary, complete, open, onToggle, children, optional, collapsedContent }: Readonly<{
  id: BookingSection; number: string; title: string; icon: ReactNode; summary: string; complete?: boolean; open: boolean; onToggle: () => void; children: ReactNode; optional?: boolean; collapsedContent?: ReactNode;
}>) {
  return <section data-booking-section={id} className="min-w-0 rounded-xl border border-border bg-card shadow-sm">
    <h2>
      <button type="button" aria-expanded={open} aria-controls={`booking-panel-${id}`} onClick={onToggle} className="flex min-h-[76px] w-full items-center gap-3 rounded-xl p-3 text-left sm:p-4">
        <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">{icon}</span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1"><span className="text-xs font-semibold text-primary">{number}</span><span className="text-base font-semibold text-foreground">{title}</span></span>
          <span className="mt-0.5 block break-words text-xs text-muted-foreground">{summary}</span>
        </span>
        {complete && <CheckCircle2 className="h-5 w-5 shrink-0 text-success" aria-label="Complete" />}
        {optional && !complete && <span className="hidden text-xs text-muted-foreground sm:inline">Optional</span>}
        <ChevronDown aria-hidden="true" className={`h-5 w-5 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`} />
      </button>
    </h2>
    {!open && collapsedContent && <div className="px-3 pb-3 sm:px-4">{collapsedContent}</div>}
    <div id={`booking-panel-${id}`} hidden={!open} className="border-t border-border p-3 sm:p-4">{children}</div>
  </section>;
}


interface JobFormDraft {
  vehicleMake: string;
  vehicleModel: string;
  customMake: boolean;
  customModel: boolean;
  vehicle_colour?: string;
  vehicle_year?: string;
  [key: string]: unknown;
}

export const JobForm = () => {
  const navigate = useNavigate();
  const { jobId } = useParams();
  const [searchParams] = useSearchParams();
  const isEdit = !!jobId;
  const backTarget = resolveBackTarget(searchParams, isEdit ? `/jobs/${jobId}` : "/jobs");

  const { data: existingJob, isLoading: jobLoading } = useJob(jobId ?? "");
  const createMutation = useCreateJob();
  const updateMutation = useUpdateJob();

  const formRef = useRef<HTMLFormElement | null>(null);
  const [errors, setErrors] = useState<ErrorMap>({});
  const [expanded, setExpanded] = useState<Record<BookingSection, boolean>>({ booking: true, vehicle: true, journey: isEdit, pricing: isEdit, dispatch: isEdit });
  const [formValues, setFormValues] = useState<Record<string, string>>({});
  const [reviewOpen, setReviewOpen] = useState(false);
  const [dvlaResult, setDvlaResult] = useState<VehicleLookupResult | null>(null);
  const [clientDisplayName, setClientDisplayName] = useState("");
  const [draftStatus, setDraftStatus] = useState<"idle" | "saving" | "saved" | "unavailable">("idle");
  const submitLock = useRef(false);
  const toggleSection = (id: BookingSection) => setExpanded(prev => ({ ...prev, [id]: !prev[id] }));
  const updateFormValues = useCallback(() => {
    if (!formRef.current) return;
    const next: Record<string, string> = {};
    new FormData(formRef.current).forEach((value, key) => { if (typeof value === "string") next[key] = value; });
    setFormValues(next);
  }, []);

  // Vehicle make/model selection state — SINGLE SOURCE OF TRUTH
  const [vehicleMake, setVehicleMake] = useState<string>("");
  const [vehicleModel, setVehicleModel] = useState<string>("");
  const [customMake, setCustomMake] = useState(false);
  const [customModel, setCustomModel] = useState(false);
  // For custom inputs, we use controlled values to avoid defaultValue conflicts
  const [customMakeValue, setCustomMakeValue] = useState("");
  const [customModelValue, setCustomModelValue] = useState("");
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
  const { isAdmin, isSuperAdmin } = useAuth();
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

  // Fetch active drivers for picker
  const { data: activeDrivers } = useQuery({
    queryKey: ["job-form-drivers"],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("driver_profiles")
        .select("id, full_name, display_name, phone, is_active, trade_plate_number")
        .eq("is_active", true)
        .order("full_name", { ascending: true })
        .limit(100);
      if (error) throw error;
      return data ?? [];
    },
    staleTime: 60_000,
  });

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
  const dk = isEdit ? "" : draftKey("newJob", "create");

  // Route calculation state
  const [routeResult, setRouteResult] = useState<RouteResult | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);
  // CAZ/ULEZ — pure/synchronous lookup, kept live in step with route calc
  // so the pricing panel's advisory suggestion can include it.
  const [cazRisk, setCazRisk] = useState<{ zoneCount: number; estimatedCost: number } | null>(null);
  const [mapsEnabled, setMapsEnabled] = useState(false);
  const routeDebounce = useRef<ReturnType<typeof setTimeout> | null>(null);
  const routeRevision = useRef(0);
  const autosaveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Postcode lookup state
  const [pickupSuggestions, setPickupSuggestions] = useState<AddressSuggestion[]>([]);
  const [deliverySuggestions, setDeliverySuggestions] = useState<AddressSuggestion[]>([]);
  const [pickupLookupLoading, setPickupLookupLoading] = useState(false);
  const [deliveryLookupLoading, setDeliveryLookupLoading] = useState(false);
  const [pickupLookupError, setPickupLookupError] = useState("");
  const [deliveryLookupError, setDeliveryLookupError] = useState("");

  // Track if edit data has been hydrated
  const editHydrated = useRef(false);

  useEffect(() => {
    isFeatureEnabled("MAPS_ENABLED").then(setMapsEnabled);
  }, []);

  // ─── AUTOSAVE: check for draft on mount (new job only) ───
  useEffect(() => {
    if (!dk || isEdit) return;
    const draft = loadDraft<Record<string, string> & JobFormDraft>(dk);
    if (draft?.data && Object.values(draft.data).some(value => typeof value === "string" && value.trim())) {
      setShowDraftPrompt(true);
    }
  }, [dk, isEdit]);

  // ─── AUTOSAVE: save draft on form input (new job only) ───
  const saveDraftFromForm = useCallback(() => {
    if (!dk || isEdit || !formRef.current) return;
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    setDraftStatus("saving");
    autosaveTimer.current = setTimeout(() => {
      if (!formRef.current) return;
      const data = new FormData(formRef.current);
      const draft: Record<string, string> = {};
      data.forEach((val, key) => {
        if (typeof val === "string") draft[key] = val;
      });
      // Always store the controlled state values for make/model
      const effectiveMake = customMake ? customMakeValue : vehicleMake;
      const effectiveModel = (customModel || customMake) ? customModelValue : vehicleModel;
      const snapshot = {
        ...draft,
        vehicleMake: effectiveMake,
        vehicleModel: effectiveModel,
        customMake,
        customModel,
        customMakeValue,
        customModelValue,
      };
      saveDraft(dk, snapshot);
      const readBack = loadDraft<typeof snapshot>(dk);
      setDraftStatus(JSON.stringify(readBack?.data) === JSON.stringify(snapshot) ? "saved" : "unavailable");
    }, 800);
  }, [dk, isEdit, vehicleMake, vehicleModel, customMake, customModel, customMakeValue, customModelValue]);

  const handleRestoreDraft = () => {
    if (!dk) return;
    const draft = loadDraft<Record<string, string> & JobFormDraft & { customMakeValue?: string; customModelValue?: string }>(dk);
    if (draft?.data && formRef.current) {
      const d = draft.data;
      // Restore controlled state
      const restoredMake = d.vehicleMake || "";
      const restoredModel = d.vehicleModel || "";
      const isCustomMake = !!d.customMake;
      const isCustomModel = !!d.customModel;

      setCustomMake(isCustomMake);
      setCustomModel(isCustomModel);
      if (d.vehicle_type) {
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
        const skipKeys = ["vehicleMake", "vehicleModel", "customMake", "customModel", "customMakeValue", "customModelValue", "vehicle_make", "vehicle_model", "vehicle_type"];
        for (const [key, val] of Object.entries(d)) {
          if (skipKeys.includes(key)) continue;
          const el = fields.namedItem(key);
          if (el && "value" in el && !(el instanceof RadioNodeList)) (el as HTMLInputElement).value = val as string;
        }
      });
      requestAnimationFrame(updateFormValues);
      setExpanded(prev => ({ ...prev, booking: true, vehicle: true, journey: true }));
      setDraftStatus("saved");
      toast({ title: "Vehicle and journey draft restored. Confirm client, driver and pricing separately." });
    }
    setShowDraftPrompt(false);
  };

  const handleDiscardDraft = () => {
    if (dk) clearDraft(dk);
    setDraftStatus("idle");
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

    if (!mapsEnabled) return;
    const revision = ++routeRevision.current;
    if (routeDebounce.current) clearTimeout(routeDebounce.current);
    setRouteResult(null);
    if (!isValidUkPostcode(pickupPC) || !isValidUkPostcode(deliveryPC)) {
      setRouteLoading(false);
      return;
    }
    setRouteLoading(true);
    routeDebounce.current = setTimeout(async () => {
      try {
        const result = await calculateRoute(pickupPC, deliveryPC);
        if (revision === routeRevision.current) setRouteResult(result);
      } catch {
        if (revision === routeRevision.current) setRouteResult(null);
      } finally {
        if (revision === routeRevision.current) setRouteLoading(false);
      }
    }, 750);
  }, [mapsEnabled]);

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
    setLoading(true);
    setError("");
    setSuggestions([]);
    try {
      const outcome = await lookupPostcodeDetailed(pc);
      if (outcome.results.length > 0) setSuggestions(outcome.results);
      // Says what happened: no match, lookup limited, or lookup unreachable.
      setError(postcodeLookupMessage(outcome));
    } catch {
      setError("Couldn't fetch addresses. Please enter the address manually.");
    } finally {
      setLoading(false);
    }
  }, []);

  // The house number lives in Address Line 1 and the street in Line 2 when Google
  // gives us both. When it only gives a street, put the caret at the start of
  // Line 1 so the user can just type the number in front of it.
  const focusLine1AtStart = useCallback((side: "pickup" | "delivery") => {
    requestAnimationFrame(() => {
      const el = formRef.current?.elements.namedItem(`${side}_address_line1`) as HTMLInputElement | null;
      if (!el || typeof el.focus !== "function") return;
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

    const fd = new FormData(formRef.current);
    const pickupPC = side === "pickup" ? suggestion.postcode : (fd.get("pickup_postcode") as string || "");
    const deliveryPC = side === "delivery" ? suggestion.postcode : (fd.get("delivery_postcode") as string || "");
    if (pickupPC && deliveryPC) triggerRouteCalc(pickupPC, deliveryPC);

    saveDraftFromForm();
  }, [triggerRouteCalc, saveDraftFromForm, focusLine1AtStart]);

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

      if (fallbackPostcode) {
        const fd = new FormData(formRef.current!);
        const pickupPC = side === "pickup" ? fallbackPostcode : (fd.get("pickup_postcode") as string || "");
        const deliveryPC = side === "delivery" ? fallbackPostcode : (fd.get("delivery_postcode") as string || "");
        if (pickupPC && deliveryPC) triggerRouteCalc(pickupPC, deliveryPC);
      }
    };

    const details = await getPlaceDetails(result.placeId);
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

    if (addr.postcode) {
      const fd = new FormData(formRef.current);
      const pickupPC = side === "pickup" ? addr.postcode : (fd.get("pickup_postcode") as string || "");
      const deliveryPC = side === "delivery" ? addr.postcode : (fd.get("delivery_postcode") as string || "");
      if (pickupPC && deliveryPC) triggerRouteCalc(pickupPC, deliveryPC);
    }

    saveDraftFromForm();
  }, [triggerRouteCalc, saveDraftFromForm, focusLine1AtStart]);

  // Sync make/model + driver when editing once job is loaded
  useEffect(() => {
    if (isEdit && existingJob && !editHydrated.current) {
      editHydrated.current = true;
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
  }, [isEdit, existingJob]);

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

  useEffect(() => { updateFormValues(); }, [updateFormValues, existingJob, vehicleMake, vehicleModel, customMakeValue, customModelValue, bodyType]);
  useEffect(() => () => { if (autosaveTimer.current) clearTimeout(autosaveTimer.current); if (routeDebounce.current) clearTimeout(routeDebounce.current); }, []);

  // ─────────────────────────────────────────────
  // Validation based on FormData (uncontrolled)
  // ─────────────────────────────────────────────

  const validate = (data: FormData): boolean => {
    const e: ErrorMap = {};
    const required: [string, string][] = [
      ["vehicle_reg", "Registration is required"],
      ["vehicle_make", "Make is required"],
      ["vehicle_model", "Model is required"],
      ["vehicle_colour", "Colour is required"],
      ["pickup_contact_name", "Pickup contact name is required"],
      ["pickup_contact_phone", "Pickup phone is required"],
      ["pickup_address_line1", "Pickup address is required"],
      ["pickup_city", "Pickup city is required"],
      ["pickup_postcode", "Pickup postcode is required"],
      ["delivery_contact_name", "Delivery contact name is required"],
      ["delivery_contact_phone", "Delivery phone is required"],
      ["delivery_address_line1", "Delivery address is required"],
      ["delivery_city", "Delivery city is required"],
      ["delivery_postcode", "Delivery postcode is required"],
    ];

    for (const [field, msg] of required) {
      const val = (data.get(field) as string | null)?.trim() ?? "";
      if (!val) e[field] = msg;
    }

    // New jobs must say where they came from (weekly numbers by channel).
    if (!isEdit && !((data.get("job_source") as string | null)?.trim())) {
      e.job_source = "Choose where this job came from.";
    }

    // Only for new jobs: older jobs without a client can still be edited.
    if (!isEdit && !selectedClientId && !oneOffJob) {
      e.client = "Choose the client for this job, or tick “One-off job”.";
    }

    setErrors(e);

    if (Object.keys(e).length > 0) {
      const fields = Object.keys(e);
      setExpanded(prev => ({ ...prev, ...Object.fromEntries(fields.map(field => [sectionForField(field), true])) }));
      requestAnimationFrame(() => {
        const first = fields[0];
        const element = formRef.current?.elements.namedItem(first);
        if (element instanceof HTMLElement) { element.focus(); element.scrollIntoView?.({ block: "center" }); }
        else formRef.current?.querySelector<HTMLElement>(`[data-booking-section="${sectionForField(first)}"] button`)?.focus();
      });
      toast({
        title: `Please complete ${Object.keys(e).length} required field(s).`,
        variant: "destructive",
      });
      return false;
    }
    return true;
  };

  const getStr = (data: FormData, key: string): string => {
    const v = data.get(key);
    return (typeof v === "string" ? v : "").trim();
  };

  const handleSubmit = async () => {
    if (!formRef.current || submitLock.current) return;
    const data = new FormData(formRef.current);

    // Always set make/model from our controlled state
    data.set("vehicle_make", getEffectiveMake());
    data.set("vehicle_model", getEffectiveModel());

    if (!validate(data)) return;

    const payload = {
      external_job_number: getStr(data, "external_job_number") || null,
      job_source: resolveJobSourceForSave(getStr(data, "job_source"), existingJob?.job_source),
      vehicle_reg: getStr(data, "vehicle_reg"),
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
      pickup_postcode: getStr(data, "pickup_postcode"),
      pickup_notes: getStr(data, "pickup_notes") || null,

      delivery_contact_name: getStr(data, "delivery_contact_name"),
      delivery_contact_phone: getStr(data, "delivery_contact_phone"),
      delivery_contact_email: getStr(data, "delivery_contact_email") || null,
      delivery_company: getStr(data, "delivery_company") || null,
      delivery_address_line1: getStr(data, "delivery_address_line1"),
      delivery_address_line2: getStr(data, "delivery_address_line2") || null,
      delivery_city: getStr(data, "delivery_city"),
      delivery_postcode: getStr(data, "delivery_postcode"),
      delivery_notes: getStr(data, "delivery_notes") || null,
      ...(() => {
        const caz = computeJobCaz(getStr(data, "pickup_postcode"), getStr(data, "delivery_postcode"));
        return { caz_ulez_flag: caz.flag, caz_ulez_cost: caz.cost };
      })(),

      earliest_delivery_date: getStr(data, "earliest_delivery_date") || null,
      // Driver assignment — canonical FK + display name
      driver_id: selectedDriverId ?? null,
      driver_name: selectedDriverName ?? null,
      ...(routeResult?.valid ? {
        route_distance_miles: routeResult.distanceMiles,
        route_eta_minutes: routeResult.etaMinutes,
        maps_validated: true,
      } : {}),
      ...(canEditPricing ? {
        total_price: parseNumOrNull(adminPriceInput),
        rate_per_mile: parseNumOrNull(ratePerMileInput),
      } : {}),
    };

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
        logClientEvent("job_client_link_failed", "error", {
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
      selectedDriverId !== ((existingJob as any)?.driver_id ?? null);

    submitLock.current = true;
    try {
      if (isEdit && jobId) {
        await updateMutation.mutateAsync({ jobId, input: payload });
        await linkClientAndWarn(jobId);
        if (driverNewlyAssigned) notifyJobAssigned(jobId);
        const updRef = payload.external_job_number || jobId.slice(0, 8);
        toast({ title: `Job ${updRef} updated.` });
        hapticSuccess();
        navigate(`/jobs/${jobId}`, { replace: true });
      } else {
        const job = await createMutation.mutateAsync(payload);
        if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
        if (dk) clearDraft(dk);
        await linkClientAndWarn(job.id);
        if (driverNewlyAssigned) notifyJobAssigned(job.id);
        const newRef = job.external_job_number || job.id.slice(0, 8);
        toast({ title: `Job ${newRef} created.` });
        hapticSuccess();
        navigate(`/jobs/${job.id}`, { replace: true });
      }
    } catch (err) {
      logClientEvent("job_save_failed", "error", { message: String(err) });
      toast({ title: "Save failed. Please try again.", variant: "destructive" });
      hapticError();
    } finally { submitLock.current = false; }
  };

  const isMutating =
    createMutation.isPending || updateMutation.isPending;
  const vehicleValues: Record<string, string> = { ...formValues, vehicle_make: getEffectiveMake(), vehicle_model: getEffectiveModel() };
  const vehicleComplete = requiredVehicle.every(key => !!vehicleValues[key]?.trim());
  const journeyComplete = requiredJourney.every(key => !!formValues[key]?.trim());
  const bookingComplete = (isEdit || !!selectedClientId || oneOffJob) && (isEdit || !!formValues.job_source?.trim());
  const completed = Number(bookingComplete) + Number(vehicleComplete) + Number(journeyComplete);
  const missingCount = requiredVehicle.filter(key => !vehicleValues[key]?.trim()).length + requiredJourney.filter(key => !formValues[key]?.trim()).length + Number(!isEdit && !formValues.job_source?.trim()) + Number(!isEdit && !selectedClientId && !oneOffJob);
  const vehicleSummary = [formValues.vehicle_reg, getEffectiveMake(), getEffectiveModel()].filter(Boolean).join(" · ") || "Registration and vehicle details";
  const journeySummary = [formValues.pickup_postcode, formValues.delivery_postcode].filter(Boolean).join(" → ") || "Collection and delivery addresses";
  const price = parseNumOrNull(adminPriceInput);
  const priceLabel = price === null ? "Price not set" : new Intl.NumberFormat("en-GB", { style: "currency", currency: "GBP" }).format(price);
  const requestReview = () => {
    if (!formRef.current || isMutating) return;
    const data = new FormData(formRef.current);
    data.set("vehicle_make", getEffectiveMake());
    data.set("vehicle_model", getEffectiveModel());
    if (!validate(data)) return;
    updateFormValues();
    if (isEdit) void handleSubmit();
    else setReviewOpen(true);
  };

  if (isEdit && jobLoading && !existingJob) {
    return (
      <div className="min-h-screen bg-background max-w-lg lg:max-w-3xl mx-auto">
        <FormSkeleton fields={6} />
      </div>
    );
  }

  function setDvlaInputValue(name: string, value: string) {
    const el = formRef.current?.elements.namedItem(name);
    if (!(el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement || el instanceof HTMLSelectElement)) return;
    const setter = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(el), "value")?.set;
    setter?.call(el, value);
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  }

  function applyDvlaResult(result: VehicleLookupResult) {
    if (result.make) {
      const known = CAR_MAKES.includes(result.make);
      setVehicleMake(result.make);
      setCustomMake(!known);
      setCustomMakeValue(known ? "" : result.make);
      setCustomModel(!known);
      setVehicleModel("");
      setCustomModelValue("");
    }
    if (result.colour) setDvlaInputValue("vehicle_colour", result.colour);
    if (result.year) setDvlaInputValue("vehicle_year", result.year);
    updateFormValues();
    saveDraftFromForm();
  }

  const ErrorText = ({ field }: { field: string }) =>
    errors[field] ? (
      <p className="text-xs text-destructive mt-1">
        {errors[field]}
      </p>
    ) : null;

  return (
    <div className="min-h-screen bg-muted/40 pb-[calc(9rem+env(safe-area-inset-bottom,0px))]">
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

      <AppHeader
        title={isEdit ? "Edit Job" : "Create job"}
        subtitle={isEdit ? "Update vehicle movement details" : "Book a new vehicle movement"}
        showBack
        onBack={() => navigate(backTarget)}
      />
      <div className="mx-auto max-w-7xl space-y-4 p-3 sm:p-5 lg:p-8">
        <form
          ref={formRef}
          className="space-y-4 lg:grid lg:grid-cols-[minmax(0,1.25fr)_minmax(0,1fr)] lg:items-start lg:gap-4 lg:space-y-0"
          onChange={() => { updateFormValues(); saveDraftFromForm(); }}
          onInput={updateFormValues}
          onInvalidCapture={e => { const el = e.target as HTMLInputElement; const id = sectionForField(el.name || el.id); setExpanded(prev => ({ ...prev, [id]: true })); }}
          onSubmit={(e) => {
            e.preventDefault();
            requestReview();
          }}
        >
          <div className="rounded-xl border border-border bg-card p-4 shadow-sm lg:col-span-2">
            <div className="flex items-center justify-between gap-2"><h2 className="text-sm font-semibold">Booking progress</h2><span className="text-xs text-muted-foreground">{completed} of 3 required sections complete</span></div>
            <div className="mt-3 flex gap-1.5" role="progressbar" aria-label="Required booking sections" aria-valuenow={completed} aria-valuemax={3} aria-valuemin={0}>
              {[bookingComplete, vehicleComplete, journeyComplete].map((done, i) => <span key={i} className={`h-2 flex-1 rounded-full ${done ? "bg-primary" : "bg-muted"}`} />)}
            </div>
            <p className="mt-2 text-xs text-muted-foreground">Pricing and driver assignment can be completed later.</p>
          </div>
          <div className="min-w-0 space-y-4">
            <BookingPanel id="booking" number="01" title="Client & booking" icon={<Building2 className="h-5 w-5" aria-hidden="true" />} summary={[selectedClientId ? (clientDisplayName || "Client selected") : oneOffJob ? "One-off booking" : "Choose a client", formValues.job_source].filter(Boolean).join(" · ")} complete={bookingComplete} open={expanded.booking} onToggle={() => toggleSection("booking")}>
          {/* CLIENT PROFILE — required for new jobs unless marked one-off */}
          <div className="space-y-3">
            <h3 className="font-semibold text-lg">Client{!isEdit && " *"}</h3>
            <p className="text-xs text-muted-foreground">
              Links the job to the client's portal and their invoices.
            </p>
            <div className="flex items-center gap-2">
              <ClientPickerCombobox
                className="flex-1 min-w-0"
                value={selectedClientId}
                onSelect={(id, name) => {
                  setSelectedClientId(id);
                  setClientDisplayName(name ?? "");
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
              <Button type="button" variant="outline" size="sm" className="min-h-12 shrink-0" onClick={() => setNewClientOpen(true)}>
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
            {/* Job Number */}
            <div>
              <Label htmlFor="external_job_number" className="text-sm font-medium">
                Job Number
              </Label>
              <Input
                id="external_job_number" name="external_job_number"
                placeholder="Auto-generated if left blank"
                defaultValue={
                  existingJob?.external_job_number ?? ""
                }
                className="mt-1 min-h-12 text-base sm:text-sm"
              />
              <ErrorText field="external_job_number" />
            </div>

            {/* Source — which platform / channel the job came from */}
            <div>
              <Label htmlFor="job_source" className="text-sm font-medium">
                Source{isEdit ? "" : " *"}
              </Label>
              <select
                id="job_source"
                name="job_source"
                defaultValue={existingJob?.job_source ?? ""}
                className="flex min-h-12 w-full items-center rounded-md border border-input bg-background px-3 py-2 text-base sm:text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 mt-1"
              >
                <option value="">{isEdit ? "Not recorded" : "Select source"}</option>
                {jobSourceOptions(existingJob?.job_source).map((o) => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
              <ErrorText field="job_source" />
            </div>

          </div>


</BookingPanel>
            <BookingPanel id="vehicle" number="02" title="Vehicle details" icon={<CarFront className="h-5 w-5" aria-hidden="true" />} summary={vehicleSummary} complete={vehicleComplete} collapsedContent={formValues.vehicle_reg ? <div className="space-y-2"><UKPlate reg={formValues.vehicle_reg} size="standard" /><VehicleComplianceSummary registration={formValues.vehicle_reg} result={dvlaResult} earliestDelivery={formValues.earliest_delivery_date} showHeading={false} /></div> : undefined} open={expanded.vehicle} onToggle={() => toggleSection("vehicle")}>
          {/* VEHICLE DETAILS */}
          <div className="space-y-4">
            <h3 className="font-semibold text-lg">
              Vehicle Details
            </h3>

            {/* Registration + DVLA Lookup */}
            <JobVehicleLookup key={jobId ?? "new"} formRef={formRef} initialRegistration={existingJob?.vehicle_reg ?? ""} disabled={routeLoading} onFound={applyDvlaResult} onResultChange={setDvlaResult} earliestDelivery={formValues.earliest_delivery_date}>
              <ErrorText field="vehicle_reg" />
            </JobVehicleLookup>

            {formValues.vehicle_reg && <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-muted/40 p-3"><UKPlate reg={formValues.vehicle_reg} size="standard" /><div className="min-w-0"><p className="font-semibold">{[getEffectiveMake(), getEffectiveModel()].filter(Boolean).join(" ") || "Vehicle identification"}</p><p className="text-xs text-muted-foreground">{[formValues.vehicle_year, formValues.vehicle_colour].filter(Boolean).join(" · ") || "Confirm vehicle details below"}</p></div></div>}
            {/* Make — fully controlled */}
            <div>
              <Label className="text-sm font-medium">Make *</Label>
              {customMake ? (
                <div className="flex gap-2 mt-1">
                  <Input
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
                    size="sm"
                    type="button"
                    onClick={() => {
                      setCustomMake(false);
                      setCustomMakeValue("");
                      setVehicleMake("");
                      setVehicleModel("");
                      setCustomModelValue("");
                    }}
                  >
                    List
                  </Button>
                </div>
              ) : (
                <>
                  <select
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
                    className="flex min-h-12 w-full items-center rounded-md border border-input bg-background px-3 py-2 text-base sm:text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 mt-1"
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
              <Label className="text-sm font-medium">
                Model *
              </Label>
              {customModel || customMake ? (
                <div className="flex gap-2 mt-1">
                  <Input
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
                      size="sm"
                      type="button"
                      onClick={() => {
                        setCustomModel(false);
                        setCustomModelValue("");
                        setVehicleModel("");
                      }}
                    >
                      List
                    </Button>
                  )}
                </div>
              ) : (
                <>
                  <select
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
                    className="flex min-h-12 w-full items-center rounded-md border border-input bg-background px-3 py-2 text-base sm:text-sm ring-offset-background focus:outline-none focus:ring-2 focus:ring-ring focus:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50 mt-1"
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
                  id="vehicle_colour" name="vehicle_colour"
                  placeholder="e.g. Metallic Black"
                  defaultValue={
                    existingJob?.vehicle_colour ?? ""
                  }
                  className="mt-1 min-h-12 text-base sm:text-sm"
                />
                <ErrorText field="vehicle_colour" />
              </div>
              <div>
                <Label htmlFor="vehicle_year" className="text-sm font-medium">
                  Year
                </Label>
                <Input
                  id="vehicle_year" name="vehicle_year"
                  type="number"
                  inputMode="numeric"
                  placeholder="e.g. 2020"
                  defaultValue={existingJob?.vehicle_year ?? ""}
                  className="mt-1 min-h-12 text-base sm:text-sm"
                />
              </div>
            </div>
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
                className="mt-1 min-h-12 w-full rounded-md border border-input bg-background px-3 text-base sm:text-sm"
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
                {!bodyTypeTouched && suggestedBody
                  ? `Suggested from ${effectiveMakeForBody} ${effectiveModelForBody}. Change it if this vehicle is different.`
                  : bodyType
                    ? "Picks the vehicle diagram used for damage recording."
                    : effectiveModelForBody
                      ? "This model comes in more than one shape. Choose it, or leave unset and the driver picks at inspection."
                      : "Fills in from the make and model, or choose it now."}
              </p>
            </div>
          </div>


</BookingPanel>
            <BookingPanel id="journey" number="03" title="Collection & delivery" icon={<Route className="h-5 w-5" aria-hidden="true" />} summary={journeySummary} complete={journeyComplete} open={expanded.journey} onToggle={() => toggleSection("journey")}>
<div className="space-y-4">          {/* PICKUP */}
          <div className="min-w-0 space-y-4 rounded-xl border border-border p-3">
            <h3 className="flex items-center gap-2 text-base font-semibold"><MapPin className="h-4 w-4 text-primary" aria-hidden="true" />Collection</h3><p className="text-xs text-muted-foreground">Search a business, address or postcode first.</p>
            <div>
              <Label className="text-sm font-medium">
                Company
              </Label>
              <BusinessSearchInput
                name="pickup_company"
                defaultValue={existingJob?.pickup_company ?? ""}
                postcode={(() => {
                  if (!formRef.current) return undefined;
                  return (new FormData(formRef.current).get("pickup_postcode") as string) || undefined;
                })()}
                onSelect={(r) => handleBusinessSelect("pickup", r)}
                className="mt-1 min-h-12 text-base sm:text-sm"
              />
            </div>
            <div>
              <Label className="text-sm font-medium">
                Search address
              </Label>
              <AddressSearchInput
                className="mt-1 min-h-12 text-base sm:text-sm"
                onSelect={(p) =>
                  handleBusinessSelect("pickup", { placeId: p.placeId, name: p.main, address: p.text, types: [] }, { focusNumber: true })
                }
              />
            </div>
            <div className="flex items-end gap-2"><div className="min-w-0 flex-1">
              <div>
                <Label htmlFor="pickup_postcode" className="text-sm font-medium">
                  Postcode *
                </Label>
                <Input
                  id="pickup_postcode" name="pickup_postcode"
                  defaultValue={
                    existingJob?.pickup_postcode ?? ""
                  }
                  className="mt-1 min-h-12 text-base sm:text-sm"
                  onChange={(e) => {
                    const deliveryPC = formRef.current ? new FormData(formRef.current).get("delivery_postcode") as string : "";
                    if (deliveryPC) triggerRouteCalc(e.target.value, deliveryPC);
                  }}
                  onBlur={(e) => {
                    const deliveryPC = formRef.current ? new FormData(formRef.current).get("delivery_postcode") as string : "";
                    if (deliveryPC) triggerRouteCalc(e.target.value, deliveryPC);
                  }}
                />
                <ErrorText field="pickup_postcode" />
              </div>
</div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-12 shrink-0"
              disabled={pickupLookupLoading}
              onClick={() => handleFindAddress("pickup")}
            >
              {pickupLookupLoading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Search className="h-4 w-4 mr-2" />}
              Find Address
            </Button>
</div>
            {pickupLookupError && (
              <p className="text-xs text-muted-foreground">{pickupLookupError}</p>
            )}
            {pickupSuggestions.length > 0 && (
              <div className="border border-border rounded-md bg-popover shadow-md max-h-48 overflow-y-auto">
                {pickupSuggestions.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="w-full text-left px-3 py-2 text-sm hover:bg-accent hover:text-accent-foreground border-b border-border last:border-b-0"
                    onClick={() => handleSelectSuggestion("pickup", s)}
                  >
                    {s.label}
                  </button>
                ))}
                <button
                  type="button"
                  className="w-full text-left px-3 py-2 text-xs text-muted-foreground hover:bg-accent"
                  onClick={() => setPickupSuggestions([])}
                >
                  Can't find it? Enter address manually instead.
                </button>
              </div>
            )}

            <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3"><p className="text-xs font-semibold text-muted-foreground">Confirm or enter address manually</p>            <div>
              <Label htmlFor="pickup_address_line1" className="text-sm font-medium">
                Address Line 1 *
              </Label>
              <Input
                id="pickup_address_line1" name="pickup_address_line1"
                defaultValue={
                  existingJob?.pickup_address_line1 ?? ""
                }
                className="mt-1 min-h-12 text-base sm:text-sm"
              />
              <ErrorText field="pickup_address_line1" />
            </div>
            <div>
              <Label htmlFor="pickup_address_line2" className="text-sm font-medium">
                Address Line 2
              </Label>
              <Input
                id="pickup_address_line2" name="pickup_address_line2"
                defaultValue={
                  existingJob?.pickup_address_line2 ?? ""
                }
                className="mt-1 min-h-12 text-base sm:text-sm"
              />
            </div>
              <div>
                <Label htmlFor="pickup_city" className="text-sm font-medium">
                  City *
                </Label>
                <Input
                  id="pickup_city" name="pickup_city"
                  defaultValue={
                    existingJob?.pickup_city ?? ""
                  }
                  className="mt-1 min-h-12 text-base sm:text-sm"
                />
                <ErrorText field="pickup_city" />
              </div>
            <AddressCheck formRef={formRef} side="pickup" />
</div>
            <div>
              <Label htmlFor="pickup_contact_name" className="text-sm font-medium">
                Contact Name *
              </Label>
              <Input
                id="pickup_contact_name" name="pickup_contact_name"
                defaultValue={
                  existingJob?.pickup_contact_name ?? ""
                }
                className="mt-1 min-h-12 text-base sm:text-sm"
              />
              <ErrorText field="pickup_contact_name" />
            </div>
            <div>
              <Label htmlFor="pickup_contact_phone" className="text-sm font-medium">
                Phone *
              </Label>
              <Input
                id="pickup_contact_phone" name="pickup_contact_phone" type="tel" inputMode="tel" autoComplete="tel"
                defaultValue={
                  existingJob?.pickup_contact_phone ?? ""
                }
                className="mt-1 min-h-12 text-base sm:text-sm"
              />
              <ErrorText field="pickup_contact_phone" />
            </div>
            <div>
              <Label className="text-sm font-medium">
                Email
              </Label>
              <Input
                type="email"
                name="pickup_contact_email"
                defaultValue={
                  existingJob?.pickup_contact_email ?? ""
                }
                className="mt-1 min-h-12 text-base sm:text-sm"
              />
              <ErrorText field="pickup_contact_email" />
            </div>
            <div>
              <Label htmlFor="pickup_notes" className="text-sm font-medium">
                Pickup Notes
              </Label>
              <Textarea
                id="pickup_notes" name="pickup_notes"
                defaultValue={existingJob?.pickup_notes ?? ""}
                className="mt-1 min-h-12 text-base sm:text-sm"
              />
            </div>
          </div>

          {/* DELIVERY */}
          <div className="min-w-0 space-y-4 rounded-xl border border-border p-3">
            <h3 className="flex items-center gap-2 text-base font-semibold"><MapPin className="h-4 w-4 text-primary" aria-hidden="true" />Delivery</h3><p className="text-xs text-muted-foreground">Search a business, address or postcode first.</p>
            <div>
              <Label className="text-sm font-medium">
                Company
              </Label>
              <BusinessSearchInput
                name="delivery_company"
                defaultValue={existingJob?.delivery_company ?? ""}
                postcode={(() => {
                  if (!formRef.current) return undefined;
                  return (new FormData(formRef.current).get("delivery_postcode") as string) || undefined;
                })()}
                onSelect={(r) => handleBusinessSelect("delivery", r)}
                className="mt-1 min-h-12 text-base sm:text-sm"
              />
            </div>
            <div>
              <Label className="text-sm font-medium">
                Search address
              </Label>
              <AddressSearchInput
                className="mt-1 min-h-12 text-base sm:text-sm"
                onSelect={(p) =>
                  handleBusinessSelect("delivery", { placeId: p.placeId, name: p.main, address: p.text, types: [] }, { focusNumber: true })
                }
              />
            </div>
            <div className="flex items-end gap-2"><div className="min-w-0 flex-1">
              <div>
                <Label htmlFor="delivery_postcode" className="text-sm font-medium">
                  Postcode *
                </Label>
                <Input
                  id="delivery_postcode" name="delivery_postcode"
                  defaultValue={
                    existingJob?.delivery_postcode ?? ""
                  }
                  className="mt-1 min-h-12 text-base sm:text-sm"
                  onChange={(e) => {
                    const pickupPC = formRef.current ? new FormData(formRef.current).get("pickup_postcode") as string : "";
                    if (pickupPC) triggerRouteCalc(pickupPC, e.target.value);
                  }}
                  onBlur={(e) => {
                    const pickupPC = formRef.current ? new FormData(formRef.current).get("pickup_postcode") as string : "";
                    if (pickupPC) triggerRouteCalc(pickupPC, e.target.value);
                  }}
                />
                <ErrorText field="delivery_postcode" />
              </div>
</div>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="min-h-12 shrink-0"
              disabled={deliveryLookupLoading}
              onClick={() => handleFindAddress("delivery")}
            >
              {deliveryLookupLoading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : <Search className="h-4 w-4 mr-2" />}
              Find Address
            </Button>
</div>
            {deliveryLookupError && (
              <p className="text-xs text-muted-foreground">{deliveryLookupError}</p>
            )}
            {deliverySuggestions.length > 0 && (
              <div className="border border-border rounded-md bg-popover shadow-md max-h-48 overflow-y-auto">
                {deliverySuggestions.map((s) => (
                  <button
                    key={s.id}
                    type="button"
                    className="w-full text-left px-3 py-2 text-sm hover:bg-accent hover:text-accent-foreground border-b border-border last:border-b-0"
                    onClick={() => handleSelectSuggestion("delivery", s)}
                  >
                    {s.label}
                  </button>
                ))}
                <button
                  type="button"
                  className="w-full text-left px-3 py-2 text-xs text-muted-foreground hover:bg-accent"
                  onClick={() => setDeliverySuggestions([])}
                >
                  Can't find it? Enter address manually instead.
                </button>
              </div>
            )}

            <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-3"><p className="text-xs font-semibold text-muted-foreground">Confirm or enter address manually</p>            <div>
              <Label htmlFor="delivery_address_line1" className="text-sm font-medium">
                Address Line 1 *
              </Label>
              <Input
                id="delivery_address_line1" name="delivery_address_line1"
                defaultValue={
                  existingJob?.delivery_address_line1 ?? ""
                }
                className="mt-1 min-h-12 text-base sm:text-sm"
              />
              <ErrorText field="delivery_address_line1" />
            </div>
            <div>
              <Label htmlFor="delivery_address_line2" className="text-sm font-medium">
                Address Line 2
              </Label>
              <Input
                id="delivery_address_line2" name="delivery_address_line2"
                defaultValue={
                  existingJob?.delivery_address_line2 ?? ""
                }
                className="mt-1 min-h-12 text-base sm:text-sm"
              />
            </div>
              <div>
                <Label htmlFor="delivery_city" className="text-sm font-medium">
                  City *
                </Label>
                <Input
                  id="delivery_city" name="delivery_city"
                  defaultValue={
                    existingJob?.delivery_city ?? ""
                  }
                  className="mt-1 min-h-12 text-base sm:text-sm"
                />
                <ErrorText field="delivery_city" />
              </div>
            <AddressCheck formRef={formRef} side="delivery" />
</div>
            <div>
              <Label htmlFor="delivery_contact_name" className="text-sm font-medium">
                Contact Name *
              </Label>
              <Input
                id="delivery_contact_name" name="delivery_contact_name"
                defaultValue={
                  existingJob?.delivery_contact_name ?? ""
                }
                className="mt-1 min-h-12 text-base sm:text-sm"
              />
              <ErrorText field="delivery_contact_name" />
            </div>
            <div>
              <Label htmlFor="delivery_contact_phone" className="text-sm font-medium">
                Phone *
              </Label>
              <Input
                id="delivery_contact_phone" name="delivery_contact_phone" type="tel" inputMode="tel" autoComplete="tel"
                defaultValue={
                  existingJob?.delivery_contact_phone ?? ""
                }
                className="mt-1 min-h-12 text-base sm:text-sm"
              />
              <ErrorText field="delivery_contact_phone" />
            </div>
            <div>
              <Label className="text-sm font-medium">
                Email
              </Label>
              <Input
                type="email"
                name="delivery_contact_email"
                defaultValue={
                  existingJob?.delivery_contact_email ?? ""
                }
                className="mt-1 min-h-12 text-base sm:text-sm"
              />
              <ErrorText field="delivery_contact_email" />
            </div>
            <div>
              <Label htmlFor="delivery_notes" className="text-sm font-medium">
                Delivery Notes
              </Label>
              <Textarea
                id="delivery_notes" name="delivery_notes"
                defaultValue={
                  existingJob?.delivery_notes ?? ""
                }
                className="mt-1 min-h-12 text-base sm:text-sm"
              />
            </div>

            </div>

</div>          {/* Route estimate (Maps) */}
          {mapsEnabled && (routeLoading || routeResult) && (
            <div className="mt-4 space-y-3 rounded-xl border border-border bg-muted/40 p-4">
              <h3 className="font-semibold text-sm flex items-center gap-2">
                <Navigation className="h-4 w-4 text-primary" /> Journey overview
              </h3>
              {routeLoading ? (
                <div className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" /> Calculating route…
                </div>
              ) : routeResult?.valid ? (
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-lg border border-border bg-card p-3"><p className="flex items-center gap-1 text-xs text-muted-foreground"><MapPin className="h-4 w-4 text-primary" aria-hidden="true" />Distance</p><p className="mt-1 text-xl font-semibold tabular-nums">{routeResult.distanceText ?? `${routeResult.distanceMiles} mi`}</p></div>
                  <div className="rounded-lg border border-border bg-card p-3"><p className="flex items-center gap-1 text-xs text-muted-foreground"><Clock className="h-4 w-4 text-primary" aria-hidden="true" />Driving time</p><p className="mt-1 text-xl font-semibold tabular-nums">{routeResult.durationText ?? `${routeResult.etaMinutes} min`}</p></div>
                </div>
              ) : (
                <p className="text-xs text-destructive">{routeResult?.error || "No route found"}</p>
              )}
              {cazRisk && <div className="flex justify-between gap-2 border-t pt-2 text-sm"><span>Potential CAZ / ULEZ charges</span><strong>£{cazRisk.estimatedCost.toFixed(2)}</strong></div>}
              <p className="text-xs text-muted-foreground">Estimates only; confirm route and charges before dispatch.</p>
            </div>
          )}


</BookingPanel>
          </div>
          <div className="min-w-0 space-y-4">
            {canEditPricing && (<BookingPanel id="pricing" number="04" title="Job pricing" icon={<PoundSterling className="h-5 w-5" aria-hidden="true" />} summary={priceLabel} optional complete={price !== null} open={expanded.pricing} onToggle={() => toggleSection("pricing")}>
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
                Manually set the final job price here. This is what invoices will use. Leave per-mile / minimum blank to fall back to the client rate card or org defaults.
              </AdvisoryNote>
              <div className="space-y-3">
                <div>
                  <Label htmlFor="job-total-price" className="text-sm font-medium">Agreed job price (£)</Label>
                  <Input
                    id="job-total-price"
                    className="mt-1 h-14 text-xl font-semibold tabular-nums"
                    type="number"
                    step="0.01"
                    min={0}
                    inputMode="decimal"
                    value={adminPriceInput}
                    onChange={(e) => setAdminPriceInput(e.target.value)}
                    placeholder="e.g. 250.00"
                  />
                </div>
                <details open={!!ratePerMileInput || !!minimumChargeInput || undefined} className="rounded-lg border border-border p-3">
                  <summary className="cursor-pointer text-sm font-medium">Advanced pricing options</summary>
                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <Label htmlFor="job-rate-per-mile" className="text-xs">Rate £/mile (override)</Label>
                  <Input
                    id="job-rate-per-mile"
                    type="number"
                    step="0.01"
                    min={0}
                    inputMode="decimal"
                    value={ratePerMileInput}
                    onChange={(e) => setRatePerMileInput(e.target.value)}
                    placeholder="defaults to client/org"
                  />
                </div>
                <div>
                  <Label htmlFor="job-min-charge" className="text-xs">Min charge £ (override)</Label>
                  <Input
                    id="job-min-charge"
                    type="number"
                    step="0.01"
                    min={0}
                    inputMode="decimal"
                    value={minimumChargeInput}
                    onChange={(e) => setMinimumChargeInput(e.target.value)}
                    placeholder="defaults to client/org"
                  />
                </div>

                  </div>
                </details>
              </div>
            </SectionCard>
          )}

          {/* Pricing Suggestion (admin advisory only) */}
          <PricingSuggestionPanel
            jobId={isEdit ? jobId ?? null : null}
            orgId={(existingJob as { org_id?: string } | undefined)?.org_id ?? null}
            clientId={selectedClientId ?? (existingJob as { client_id?: string | null } | undefined)?.client_id ?? null}
            currentTotalPrice={parseNumOrNull(adminPriceInput) ?? (existingJob as { total_price?: number | null } | undefined)?.total_price ?? null}
            inputs={{
              routeMiles: routeResult?.valid ? routeResult.distanceMiles : null,
              urgency: "standard",
              ratePerMileOverride: parseNumOrNull(ratePerMileInput),
              minimumChargeOverride: parseNumOrNull(minimumChargeInput),
              cazRisk,
            }}
            onAccepted={(p) => setAdminPriceInput(String(p))}
          />


</BookingPanel>)}
            <BookingPanel id="dispatch" number="05" title="Driver & scheduling" icon={<CalendarDays className="h-5 w-5" aria-hidden="true" />} summary={[selectedDriverName || "Unassigned", formValues.earliest_delivery_date].filter(Boolean).join(" · ")} optional complete={!!selectedDriverId} open={expanded.dispatch} onToggle={() => toggleSection("dispatch")}>
          {/* DRIVER ASSIGNMENT */}
          <div className="space-y-4">
            <h3 className="font-semibold text-lg">Driver Assignment</h3>
            <div>
              <Label className="text-sm font-medium">Assign Driver</Label>
              <Popover open={driverPickerOpen} onOpenChange={setDriverPickerOpen}>
                <PopoverTrigger asChild>
                  <Button
                    type="button"
                    variant="outline"
                    role="combobox"
                    aria-expanded={driverPickerOpen}
                    className="w-full min-h-12 justify-between mt-1 font-normal"
                  >
                    {selectedDriverName ? (
                      <span className="flex items-center gap-1.5">
                        <UserCheck className="h-3.5 w-3.5 text-primary" />
                        {selectedDriverName}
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
                        placeholder="Search drivers…"
                        className="pl-7 h-8 text-xs"
                        value={driverSearch}
                        onChange={(e) => setDriverSearch(e.target.value)}
                        autoFocus
                      />
                    </div>
                  </div>
                  <div className="max-h-[200px] overflow-y-auto">
                    {selectedDriverId && (
                      <button
                        type="button"
                        className="w-full flex items-center gap-2 px-3 py-2 text-left text-xs hover:bg-muted/60 text-destructive border-b border-border"
                        onClick={() => {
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
                      <p className="text-xs text-muted-foreground text-center py-4">No active drivers found.</p>
                    ) : (
                      filteredDrivers.map((d) => {
                        const label = d.display_name || d.full_name;
                        const isSelected = d.id === selectedDriverId;
                        return (
                          <button
                            type="button"
                            key={d.id}
                            className={`w-full flex items-center justify-between px-3 py-3 text-left text-sm transition-colors ${
                              isSelected ? "bg-primary/10 font-medium" : "hover:bg-muted/60"
                            }`}
                            onClick={() => {
                              setSelectedDriverId(d.id);
                              setSelectedDriverName(label);
                              setDriverPickerOpen(false);
                              setDriverSearch("");
                            }}
                          >
                            <div className="flex flex-col">
                              <span className="text-foreground">{label}</span>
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
            <div>
              <Label htmlFor="earliest_delivery_date" className="text-sm font-medium">
                Earliest Delivery Date
              </Label>
              <Input
                id="earliest_delivery_date" name="earliest_delivery_date"
                type="date"
                defaultValue={
                  existingJob?.earliest_delivery_date ?? ""
                }
                className="mt-1 min-h-12 text-base sm:text-sm"
              />
            </div>
          </div>


</BookingPanel>
          </div>
          <div className="fixed inset-x-0 bottom-0 z-40 border-t border-border bg-card/95 px-3 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] shadow-lg backdrop-blur">
            <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-2 sm:flex-nowrap">
              <div className="min-w-0 flex-1 basis-full sm:basis-auto" aria-live="polite">
                <p className="text-xs font-medium">{missingCount ? `${missingCount} required fields remaining` : "Required details complete"}</p>
                {!isEdit && <p className="text-xs text-muted-foreground">{draftStatus === "saved" ? "Vehicle & journey draft saved locally" : draftStatus === "saving" ? "Saving draft…" : draftStatus === "unavailable" ? "Local draft storage unavailable" : "Draft saves on this device"}</p>}
              </div>
              {!isEdit && <Button type="button" variant="outline" className="min-h-11 flex-1 sm:flex-none" onClick={() => saveDraftFromForm()}>Save draft</Button>}
              <Button type="submit" disabled={isMutating} className="min-h-11 flex-1 gap-2 sm:flex-none">{isMutating && <Loader2 className="h-4 w-4 animate-spin" />}{isEdit ? "Update Job" : "Review & Create Job"}<ArrowRight className="h-4 w-4" /></Button>
            </div>
          </div>
        </form>
        <Dialog open={reviewOpen} onOpenChange={open => { if (!isMutating) setReviewOpen(open); }}>
          <DialogContent className="max-h-[85dvh] overflow-y-auto">
            <DialogHeader><DialogTitle>Review job</DialogTitle></DialogHeader>
            <div className="space-y-3 text-sm">
              <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Client & booking</p><p className="font-medium">{oneOffJob ? "One-off booking" : (clientDisplayName || "Client selected")} · {formValues.job_source}</p><p>{formValues.external_job_number || "Reference auto-generated"}</p></div>
              <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Vehicle</p><p className="font-medium">{vehicleSummary}</p><p>{formValues.vehicle_colour} {formValues.vehicle_year}</p><div className="mt-3"><VehicleComplianceSummary registration={formValues.vehicle_reg || ""} result={dvlaResult} earliestDelivery={formValues.earliest_delivery_date} showHeading={false} /></div></div>
              {["pickup", "delivery"].map(side => <div key={side} className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">{side === "pickup" ? "Collection" : "Delivery"}</p><p className="font-medium">{[formValues[`${side}_address_line1`], formValues[`${side}_address_line2`], formValues[`${side}_city`], formValues[`${side}_postcode`]].filter(Boolean).join(", ")}</p><p>{formValues[`${side}_contact_name`]} · {formValues[`${side}_contact_phone`]}</p></div>)}
              {canEditPricing && <div className="flex justify-between rounded-lg bg-muted p-3"><span>Agreed job price</span><strong>{priceLabel}</strong></div>}
              <div className="rounded-lg border p-3"><p className="text-xs text-muted-foreground">Driver & scheduling</p><p>{selectedDriverName || "Unassigned"} · {formValues.earliest_delivery_date || "No earliest delivery date"}</p>{selectedDriverId && <p className="text-xs text-muted-foreground">The assigned driver may receive a notification when the job is created.</p>}</div>
            </div>
            <div className="flex gap-2"><Button type="button" variant="outline" disabled={isMutating} onClick={() => setReviewOpen(false)} className="flex-1">Back to edit</Button><Button type="button" disabled={isMutating} onClick={() => void handleSubmit()} className="flex-1">{isMutating ? "Creating…" : "Confirm & create"}</Button></div>
          </DialogContent>
        </Dialog>
        {/* Outside the job <form>: React bubbles a portalled dialog's submit
            event to its React ancestors, so inside it the client form's
            submit would also submit the job. */}
        <ClientFormModal
          open={newClientOpen}
          onOpenChange={setNewClientOpen}
          onCreated={(c) => {
            setSelectedClientId(c.id);
            setClientDisplayName(c.name);
            setOneOffJob(false);
            setErrors((prev) => {
              if (!prev.client) return prev;
              const { client: _cleared, ...rest } = prev;
              return rest;
            });
          }}
        />
      </div>
    </div>
  );
};
