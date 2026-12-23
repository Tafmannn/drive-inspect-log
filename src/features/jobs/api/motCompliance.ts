// Client calls for MOT Compliance V2. Every rule and permission is enforced in the database;
// these wrappers only translate results and error codes into plain English.
import { supabase } from "@/integrations/supabase/client";

export const MOT_EVIDENCE_TYPES: Record<string, string> = {
  v5c_registration_document: "V5C registration document",
  certificate_of_conformity: "Certificate of conformity",
  dvsa_mot_certificate: "DVSA MOT certificate",
  repair_or_retest_record: "Repair or retest record",
  temporary_exemption_certificate: "Temporary exemption certificate (TEC)",
  historic_vehicle_declaration: "Historic vehicle declaration",
  v112_exemption: "V112 exemption declaration",
  import_documentation: "Import documentation",
  category_confirmation: "Vehicle category confirmation",
  other_official_document: "Other official document",
};
export const MOT_USE_CATEGORIES = ["standard", "one_year", "heavy_annual_test", "unknown"] as const;
export type MotUseCategoryValue = typeof MOT_USE_CATEGORIES[number];

import { motErrorMessage } from "@/lib/motErrors";
export { motErrorMessage };

function fail(error: { message?: string } | null, fallback: string): never {
  throw new Error(motErrorMessage(error) ?? fallback);
}

type Rpc = (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string; details?: string } | null }>;
const rpc: Rpc = (fn, args) => (supabase.rpc as unknown as Rpc)(fn, args);

export async function fetchJobMotCompliance(jobId: string): Promise<Record<string, unknown>> {
  const { data, error } = await rpc("get_job_mot_compliance", { p_job_id: jobId });
  if (error || !data) fail(error, "Could not load MOT compliance for this job.");
  return data as Record<string, unknown>;
}

export async function resolveJobMotReview(input: { jobId: string; evidenceType: string; reference: string; reason: string; coverUntil: string }) {
  const { data, error } = await rpc("resolve_job_mot_review", {
    p_job_id: input.jobId, p_evidence_type: input.evidenceType, p_evidence_reference: input.reference.trim(),
    p_reason: input.reason.trim(), p_cover_until: input.coverUntil,
  });
  if (error) fail(error, "Could not record the MOT resolution.");
  return data as Record<string, unknown>;
}

export async function revokeJobMotResolution(resolutionId: string, reason: string) {
  const { error } = await rpc("revoke_job_mot_resolution", { p_resolution_id: resolutionId, p_reason: reason.trim() });
  if (error) fail(error, "Could not revoke the MOT resolution.");
}

export async function setJobMotUseCategory(jobId: string, category: MotUseCategoryValue) {
  const { error } = await supabase.from("jobs").update({ mot_use_category: category } as never).eq("id", jobId);
  if (error) fail(error, "Could not update the vehicle's MOT category.");
}
