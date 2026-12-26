/**
 * The few details the side panel needs about the selected job that the list
 * does not carry: when it was collected and delivered, who signed, and the
 * price with a guide beside it. Read-only.
 */
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { getActiveClientRateCard } from "@/lib/clientApi";
import { fetchPricingByJobId } from "@/lib/jobPricingApi";
import { suggestJobPrice } from "@/lib/pricingBrain";
import { loadPricingDefaults } from "@/lib/pricingDefaults";
import { buildSignatureMap } from "../../hooks/useClosureReview";

export interface JobGlance {
  collectedAt: string | null;
  deliveredAt: string | null;
  routeMiles: number | null;
  /** Null until there is a delivery inspection to sign. */
  signed: { driver: boolean; customer: boolean } | null;
  price: number | null;
  /** Advisory, from the same rules as the job's own price guide. Null when the distance is not known. */
  guide: number | null;
}

interface GlanceInspection {
  job_id: string;
  type: string;
  run_id: string | null;
  inspected_at: string | null;
  created_at: string;
  driver_signature_url: string | null;
  customer_signature_url: string | null;
}

const money = (value: unknown): number | null => {
  const n = value == null ? NaN : Number(value);
  return Number.isFinite(n) && n > 0 ? n : null; // a zero price means it was never set
};

async function loadGlance(id: string): Promise<JobGlance> {
  const [jobRes, inspectionRes, pricing, defaults] = await Promise.all([
    supabase.from("jobs").select("id, client_id, priority, route_distance_miles, completed_at, current_run_id").eq("id", id).maybeSingle(),
    supabase.from("inspections")
      .select("job_id, type, run_id, inspected_at, created_at, driver_signature_url, customer_signature_url")
      .eq("job_id", id).is("archived_at", null),
    fetchPricingByJobId([id]),
    loadPricingDefaults(),
  ]);
  if (jobRes.error) throw jobRes.error;
  if (inspectionRes.error) throw inspectionRes.error;
  const job = jobRes.data;
  if (!job) throw new Error("This job is no longer available.");

  // Only this run's inspections: a reopened job starts again.
  const own = ((inspectionRes.data ?? []) as GlanceInspection[]).filter((i) => !i.run_id || i.run_id === job.current_run_id);
  const at = (type: string) => {
    const hit = own.find((i) => i.type === type);
    return hit ? hit.inspected_at ?? hit.created_at : null;
  };
  const rate = pricing.get(id);
  const card = job.client_id ? await getActiveClientRateCard(job.client_id) : null;
  const { suggestedPrice } = suggestJobPrice({
    routeMiles: job.route_distance_miles,
    ratePerMile: money(rate?.rate_per_mile) ?? defaults.MIN_RATE_PER_MILE,
    minimumCharge: defaults.MIN_CHARGE,
    urgency: job.priority?.toLowerCase() === "urgent" ? "urgent" : "standard",
    clientRateCard: card,
  });
  return {
    collectedAt: at("pickup"),
    deliveredAt: at("delivery") ?? job.completed_at,
    routeMiles: job.route_distance_miles,
    signed: buildSignatureMap(own.filter((i) => i.type === "delivery"))[id] ?? null,
    price: money(rate?.total_price),
    guide: suggestedPrice,
  };
}

export function useJobGlance(id: string | null) {
  return useQuery({
    // Under ["jobs"], so any job change in the app refreshes it.
    queryKey: ["jobs", "control", "glance", id],
    queryFn: () => loadGlance(id!),
    enabled: !!id,
    staleTime: 30_000,
  });
}
