/**
 * Looks up how far each driver would travel to an unassigned move, and ranks
 * them. Only for the move being looked at, once per start point, and cached, so
 * opening the Command Center does not fire a map lookup for every job.
 */
import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { calculateRoute } from "@/lib/mapsApi";
import { useFeatureFlag } from "@/hooks/useFeatureFlag";
import type { DayPlan, PlacedJob } from "./dayPlan";
import { assessDriver, bestFit, driverOrigin, rankFits, type DriverFit, type TravelLeg } from "./driverFit";

/** Most start points looked up for one move. */
const MAX_LOOKUPS = 12;

async function loadLegs(starts: string[], pickup: string): Promise<Record<string, TravelLeg>> {
  const legs = await Promise.all(starts.map(async (start) => {
    try {
      const r = await calculateRoute(start, pickup);
      return [start, r.valid ? { miles: r.distanceMiles, minutes: r.etaMinutes } : { miles: null, minutes: null }] as const;
    } catch {
      return [start, { miles: null, minutes: null }] as const; // unknown, never zero
    }
  }));
  return Object.fromEntries(legs);
}

export interface DriverFits {
  ranked: DriverFit[];
  best: DriverFit | null;
  loading: boolean;
  mapsOff: boolean;
  /** Driver records could not be read, so nobody can be ruled in or out. */
  driversFailed: boolean;
}

export function useDriverFits(plan: DayPlan | null, target: PlacedJob | null, driversChecked: boolean, driversFailed: boolean): DriverFits {
  const { enabled: maps, loading: mapsLoading } = useFeatureFlag("MAPS_ENABLED");
  const ready = !!plan && !!target && driversChecked;
  const starts = useMemo(() => {
    if (!plan || !target) return [];
    const own = plan.drivers.filter((d) => !d.blockedReason).map((d) => driverOrigin(d, plan, target).postcode);
    return [...new Set(own.filter((p): p is string => !!p))].sort((a, b) => a.localeCompare(b)).slice(0, MAX_LOOKUPS);
  }, [plan, target]);
  const pickup = target?.pickupPostcode ?? "";
  const { data: legs, isLoading } = useQuery({
    queryKey: ["control-driver-legs", pickup, starts],
    queryFn: () => loadLegs(starts, pickup),
    enabled: ready && maps && !!pickup && starts.length > 0,
    staleTime: 30 * 60_000,
  });
  return useMemo(() => {
    if (!ready || !plan || !target) return { ranked: [], best: null, loading: !driversChecked && !driversFailed, mapsOff: false, driversFailed };
    const ranked = rankFits(plan.drivers.map((d) => {
      const start = driverOrigin(d, plan, target).postcode;
      return assessDriver(d, plan, target, start ? legs?.[start] : undefined);
    }));
    return { ranked, best: bestFit(ranked), loading: isLoading || mapsLoading, mapsOff: !maps && !mapsLoading, driversFailed: false };
  }, [ready, plan, target, legs, isLoading, maps, mapsLoading, driversChecked, driversFailed]);
}
