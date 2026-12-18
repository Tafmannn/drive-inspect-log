/**
 * Legacy driver pay terms (N-01, Batch 00B).
 *
 * pay_rate / pay_basis / payout_terms no longer live on public.driver_profiles
 * (they were readable and writable by the driver themself). They are held in
 * the private driver_pay schema and reached only through admin-scoped RPCs
 * that check identity, active status, driver_pay.* permission and organisation.
 *
 * These values are UNVERIFIED legacy estimates for profitability reporting.
 * They are not driver pay agreements and must never be used to pay anyone.
 */
import { supabase } from "@/integrations/supabase/client";

export type LegacyPayBasis = "per_job" | "per_mile" | "hourly";

export interface LegacyPayTerms {
  driverProfileId: string;
  payRate: number | null;
  payBasis: LegacyPayBasis | null;
  payoutTerms: string | null;
  verificationStatus: "unverified_legacy" | "admin_entered_unverified";
}

interface Row {
  driver_profile_id: string;
  pay_rate: number | string | null;
  pay_basis: string | null;
  payout_terms: string | null;
  verification_status: string;
}

// The RPCs are newer than the generated Database types.
type RpcClient = {
  rpc: (fn: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
};
const rpc = () => supabase as unknown as RpcClient;

function toTerms(r: Row): LegacyPayTerms {
  return {
    driverProfileId: r.driver_profile_id,
    // numeric arrives as a string from PostgREST when large/precise; keep null as null.
    payRate: r.pay_rate === null || r.pay_rate === undefined ? null : Number(r.pay_rate),
    payBasis: (r.pay_basis as LegacyPayBasis | null) ?? null,
    payoutTerms: r.payout_terms ?? null,
    verificationStatus: r.verification_status as LegacyPayTerms["verificationStatus"],
  };
}

/** Admin/super-admin only. Unknown drivers are simply absent from the map. */
export async function fetchLegacyPayTerms(driverProfileIds: string[]): Promise<Map<string, LegacyPayTerms>> {
  const out = new Map<string, LegacyPayTerms>();
  if (driverProfileIds.length === 0) return out;
  const { data, error } = await rpc().rpc("driver_pay_list_legacy_terms", { p_driver_profile_ids: driverProfileIds });
  if (error) throw new Error(error.message);
  for (const r of (data ?? []) as Row[]) out.set(r.driver_profile_id, toTerms(r));
  return out;
}

/** Every change is audited server-side; a reason is mandatory. */
export async function setLegacyPayTerms(input: {
  driverProfileId: string;
  payRate: number | null;
  payBasis: LegacyPayBasis | null;
  payoutTerms: string | null;
  reason: string;
}): Promise<LegacyPayTerms> {
  const { data, error } = await rpc().rpc("driver_pay_set_legacy_terms", {
    p_driver_profile_id: input.driverProfileId,
    p_pay_rate: input.payRate,
    p_pay_basis: input.payBasis,
    p_payout_terms: input.payoutTerms,
    p_reason: input.reason,
  });
  if (error) throw new Error(error.message);
  const row = ((data ?? []) as Row[])[0];
  if (!row) throw new Error("Legacy pay terms were not saved");
  return toTerms({ ...row, driver_profile_id: input.driverProfileId });
}
