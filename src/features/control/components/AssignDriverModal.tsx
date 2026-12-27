import { ListLoadError } from "@/components/ListLoadError";
/**
 * Assign Driver Modal — compact driver picker for dispatch workflows.
 * COMPLIANCE ENFORCEMENT: Checks onboarding eligibility before assignment.
 * Uses domain event invalidation for mutation coherence.
 */
import { useState, useMemo, useEffect } from "react";
import { withMotMessage } from "@/lib/motErrors";
import { useQuery, useQueryClient, useMutation } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { invalidateForEvent } from "@/lib/mutationEvents";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Loader2, Search, UserCheck, X, ShieldAlert, Navigation } from "lucide-react";
import { toast } from "@/hooks/use-toast";
import { notifyJobAssigned } from "@/lib/pushApi";
import { isFeatureEnabled } from "@/lib/featureFlags";
import { calculateRoute } from "@/lib/mapsApi";
import { rankDriverCandidates } from "@/lib/driverAssignmentSuggestion";
import { checkDriverEligibility } from "@/lib/driverEligibility";
import { useAssignableDrivers, type DriverOption } from "../hooks/useAssignableDrivers";

interface AssignDriverModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  jobId: string;
  jobRef: string;
  currentDriverId?: string | null;
}

export function AssignDriverModal({
  open,
  onOpenChange,
  jobId,
  jobRef,
  currentDriverId,
}: AssignDriverModalProps) {
  const [search, setSearch] = useState("");
  // Touch devices: opening the dialog should not pop the keyboard over the list.
  const isTouch = typeof window !== "undefined" && !!window.matchMedia?.("(pointer: coarse)").matches;
  const [mapsEnabled, setMapsEnabled] = useState(false);
  const queryClient = useQueryClient();

  useEffect(() => {
    isFeatureEnabled("MAPS_ENABLED").then(setMapsEnabled);
  }, []);

  // Pickup postcode for the job being assigned — fetched here rather than
  // threaded through both callers (ControlOverview, ControlJobs) as a prop,
  // to keep this feature self-contained to the modal.
  const { data: pickupPostcode } = useQuery({
    queryKey: ["assign-driver-job-pickup", jobId],
    queryFn: async () => {
      const { data, error } = await supabase
        .from("jobs")
        .select("pickup_postcode")
        .eq("id", jobId)
        .maybeSingle();
      if (error) throw error;
      return data?.pickup_postcode ?? null;
    },
    enabled: open && mapsEnabled,
    staleTime: 30_000,
  });

  // Drivers plus the onboarding records used for the compliance check.
  const { drivers, driversLoading, onboardingMap, driversError, onboardingError, onboardingReady, refetch } = useAssignableDrivers(open);

  // Avoid launching hundreds of simultaneous map lookups on a large roster.
  // Proximity ranking — advisory only, never hides a driver. A driver with
  // no home_postcode, or whose route lookup fails, simply ranks after
  // drivers with a known distance (see driverAssignmentSuggestion.ts).
  const { data: rankedCandidates } = useQuery({
    queryKey: ["assign-driver-ranking", jobId, pickupPostcode, (drivers ?? []).map((d) => d.id).join(",")],
    queryFn: async ({ signal }) => {
      if (!pickupPostcode || !drivers || drivers.length === 0) return [];
      const distances = drivers.map(d => ({ driverId: d.id, distanceMiles: null as number | null }));
      let index = 0;
      const worker = async () => {
        while (!signal.aborted && index < drivers.length) {
          const i = index++;
          const origin = drivers[i].home_postcode;
          if (!origin) continue;
          try {
            const route = await calculateRoute(origin, pickupPostcode);
            if (route.valid) distances[i].distanceMiles = route.distanceMiles;
          } catch {
            // Unknown distance leaves the driver available without a mileage estimate.
          }
        }
      };
      await Promise.all(Array.from({ length: Math.min(4, drivers.length) }, worker));
      return rankDriverCandidates(
        distances.map((d) => ({
          ...d,
          maxDailyDistanceMiles: drivers.find((dr) => dr.id === d.driverId)?.max_daily_distance ?? null,
        })),
      );
    },
    enabled: open && mapsEnabled && !!pickupPostcode && !!drivers && drivers.length > 0,
    staleTime: 30_000,
  });

  const rankIndexByDriverId = useMemo(() => {
    const map = new Map<string, { distanceMiles: number | null; outsideRange: boolean; order: number }>();
    (rankedCandidates ?? []).forEach((c, i) => map.set(c.driverId, { ...c, order: i }));
    return map;
  }, [rankedCandidates]);

  // Check the expected assignment in the write itself. A no-match must
  // never send a driver notification or show a successful assignment.
  const changeDriver = async (id: string | null, name: string | null) => {
    const update = supabase.from("jobs").update({ driver_id: id, driver_name: name })
      .eq("id", jobId).eq("is_hidden", false);
    const guarded = currentDriverId ? update.eq("driver_id", currentDriverId) : update.is("driver_id", null);
    const { data, error } = await guarded.select("id").maybeSingle();
    if (error) throw withMotMessage(error);
    if (!data) {
      invalidateForEvent(queryClient, "driver_assignment_changed");
      onOpenChange(false);
      throw new Error("Job changed or unavailable. Review the current assignment and try again.");
    }
  };

  const assignMutation = useMutation({
    mutationFn: async (driver: DriverOption) => {
      const displayName = driver.display_name || driver.full_name;
      if (!onboardingReady || !checkDriverEligibility(driver, onboardingMap).eligible) {
        throw new Error("Refresh driver checks before assigning.");
      }
      await changeDriver(driver.id, displayName);
      return displayName;
    },
    onSuccess: (displayName) => {
      invalidateForEvent(queryClient, "driver_assignment_changed");
      // Best-effort push to the driver's opted-in devices; never blocks
      // or fails the assignment itself.
      notifyJobAssigned(jobId);
      toast({ title: `${displayName} assigned to ${jobRef}` });
      onOpenChange(false);
    },
    onError: (err) => {
      toast({
        title: "Assignment failed",
        description: err instanceof Error ? err.message : "Unknown error",
        variant: "destructive",
      });
    },
  });

  const unassignMutation = useMutation({
    mutationFn: async () => {
      await changeDriver(null, null);
    },
    onSuccess: () => {
      invalidateForEvent(queryClient, "driver_assignment_changed");
      toast({ title: `Driver unassigned from ${jobRef}` });
      onOpenChange(false);
    },
    onError: (err) => {
      toast({
        title: "Unassign failed",
        description: err instanceof Error ? err.message : "Unknown error",
        variant: "destructive",
      });
    },
  });

  const filtered = useMemo(() => {
    if (!drivers) return [];
    const s = search.trim().toLowerCase();
    const bySearch = !s
      ? drivers
      : drivers.filter(
          (d) =>
            d.full_name.toLowerCase().includes(s) ||
            d.display_name?.toLowerCase().includes(s) ||
            d.phone?.toLowerCase().includes(s) ||
            d.trade_plate_number?.toLowerCase().includes(s)
        );

    if (rankIndexByDriverId.size === 0) return bySearch;
    // Nearest-first when a ranking is available; drivers the ranking
    // didn't cover (shouldn't happen, but fail open) keep their place.
    return [...bySearch].sort((a, b) => {
      const ra = rankIndexByDriverId.get(a.id)?.order ?? Number.MAX_SAFE_INTEGER;
      const rb = rankIndexByDriverId.get(b.id)?.order ?? Number.MAX_SAFE_INTEGER;
      return ra - rb;
    });
  }, [drivers, search, rankIndexByDriverId]);

  const checksFailed = driversError || onboardingError;
  const waitingForChecks = !checksFailed && (driversLoading || !onboardingReady);
  const showDrivers = !checksFailed && !waitingForChecks;
  const isMutating = assignMutation.isPending || unassignMutation.isPending;

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        className="sm:max-w-md max-h-[80dvh] flex flex-col"
        // Touch devices: Radix focuses the search box on open, which pops the
        // keyboard over the driver list. Keep focus on the dialog instead.
        onOpenAutoFocus={(e) => {
          if (isTouch) e.preventDefault();
        }}
      >
        <DialogHeader>
          <DialogTitle className="text-sm">Assign Driver — {jobRef}</DialogTitle>
          <DialogDescription className="text-xs text-muted-foreground">
            Select an active, eligible driver to assign to this job.
            {rankIndexByDriverId.size > 0 && " Sorted nearest-first by home postcode."}
          </DialogDescription>
        </DialogHeader>

        <div className="relative">
          <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 h-3.5 w-3.5 text-muted-foreground" />
          <Input
            placeholder="Search drivers…"
            className="pl-8 h-8 text-xs"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            autoFocus={!isTouch}
          />
        </div>

        {currentDriverId && (
          <div className="flex items-center justify-between px-2 py-1.5 rounded-md bg-muted/50 border border-border">
            <span className="text-xs text-muted-foreground">Currently assigned</span>
            <Button
              variant="ghost"
              size="sm"
              className="min-h-11 text-xs px-2 text-destructive"
              disabled={isMutating}
              onClick={() => unassignMutation.mutate()}
            >
              <X className="h-3 w-3 mr-0.5" /> Unassign
            </Button>
          </div>
        )}

        <div className="flex-1 overflow-y-auto min-h-0 space-y-0.5 -mx-1 px-1">
          {checksFailed && (
            <ListLoadError noun="driver checks" onRetry={refetch} />
          )}
          {waitingForChecks && (
            <div className="flex items-center justify-center py-8">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          )}
          {showDrivers && filtered.length === 0 && (
            <p className="text-xs text-muted-foreground text-center py-8">
              No active drivers found.
            </p>
          )}
          {showDrivers && filtered.map((driver) => {
              const isCurrentDriver = driver.id === currentDriverId;
              const label = driver.display_name || driver.full_name;
              const eligibility = checkDriverEligibility(driver, onboardingMap);
              const rank = rankIndexByDriverId.get(driver.id);
              return (
                <button
                  type="button"
                  key={driver.id}
                  disabled={isMutating || (!isCurrentDriver && !eligibility.eligible)}
                  className={`min-h-11 w-full flex items-center justify-between gap-2 px-3 py-2 rounded-md text-left transition-colors
                    ${isCurrentDriver
                      ? "bg-primary/10 border border-primary/20"
                      : eligibility.eligible
                        ? "hover:bg-muted/60 border border-transparent"
                        : "opacity-60 border border-transparent cursor-not-allowed"
                    }
                    disabled:opacity-50`}
                  onClick={() => {
                    if (!isCurrentDriver && eligibility.eligible) {
                      assignMutation.mutate(driver);
                    }
                  }}
                >
                  <div className="flex flex-col min-w-0">
                    <span className="text-xs font-medium text-foreground truncate">
                      {label}
                    </span>
                    <span className="text-[10px] text-muted-foreground truncate">
                      {[driver.phone, driver.trade_plate_number].filter(Boolean).join(" • ") || "No phone / plate"}
                    </span>
                  </div>
                  <div className="flex items-center gap-1.5 shrink-0">
                    {isCurrentDriver && (
                      <Badge variant="outline" className="text-[9px] px-1.5 py-0 text-primary border-primary/30">
                        <UserCheck className="h-2.5 w-2.5 mr-0.5" /> Current
                      </Badge>
                    )}
                    {rank?.distanceMiles != null && !isCurrentDriver && (
                      <Badge
                        variant="outline"
                        className={`text-[9px] px-1.5 py-0 ${
                          rank.outsideRange
                            ? "text-muted-foreground border-border"
                            : "text-foreground border-border"
                        }`}
                        title={rank.outsideRange ? "Beyond this driver's stated max daily distance" : undefined}
                      >
                        <Navigation className="h-2.5 w-2.5 mr-0.5" />
                        {rank.distanceMiles.toFixed(0)} mi{rank.outsideRange ? " (far)" : ""}
                      </Badge>
                    )}
                    {!eligibility.eligible && !isCurrentDriver && (
                      <Badge variant="outline" className="text-[9px] px-1.5 py-0 text-destructive border-destructive/30">
                        <ShieldAlert className="h-2.5 w-2.5 mr-0.5" /> {eligibility.reason}
                      </Badge>
                    )}
                    {assignMutation.isPending && assignMutation.variables?.id === driver.id && (
                      <Loader2 className="h-3 w-3 animate-spin text-primary" />
                    )}
                  </div>
                </button>
              );
            })}
        </div>
      </DialogContent>
    </Dialog>
  );
}
