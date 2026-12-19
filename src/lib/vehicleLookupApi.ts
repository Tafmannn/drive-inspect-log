import type { MotHistory } from './motHistory';
import { supabase } from '@/integrations/supabase/client';

export type DvlaStatus = "available" | "not_found" | "not_configured" | "auth_failed" | "rate_limited" | "unavailable" | "invalid_response" | "bad_request";

export interface VehicleLookupResult {
  success: boolean;
  /** Independent DVLA outcome (absent from older function versions). */
  dvlaStatus?: DvlaStatus;
  /** Independent DVSA MOT history; present even when DVLA fails. */
  motHistory?: MotHistory;
  registration?: string;
  make?: string;
  colour?: string;
  year?: string;
  fuelType?: string | null;
  engineCapacity?: number | null;
  taxStatus?: string | null;
  motStatus?: string | null;
  motExpiryDate?: string | null;
  taxDueDate?: string | null;
  markedAsScrapped?: boolean | null;
  markedForExport?: boolean | null;
  monthOfFirstRegistration?: string | null;
  monthOfFirstDvlaRegistration?: string | null;
  typeApproval?: string | null;
  revenueWeight?: number | null;
  checkedAt?: string | null;
  error?: string;
  /** MOT Compliance V2: server-time decision (full for admins, operational for drivers). */
  compliance?: unknown;
  complianceSource?: "live" | "cached_evidence" | "none";
  /** Authoritative job decision when the lookup was bound to a job. */
  jobCompliance?: Record<string, unknown> | null;
}

/** User-facing text for the lookup function's error codes (unknown codes are shown as given). */
const LOOKUP_ERRORS: Record<string, string> = {
  BAD_REG: "Enter a valid registration.",
  "Invalid registration": "Enter a valid registration.",
  DVLA_UNAVAILABLE: "DVLA is not responding. Try again shortly; MOT and tax remain unverified.",
  DVLA_NOT_CONFIGURED: "DVLA lookup is not set up for this environment. MOT and tax remain unverified; contact your admin.",
  DVLA_RATE_LIMITED: "DVLA is limiting requests. Try again in a minute; MOT and tax remain unverified.",
  "Vehicle not found": "DVLA has no record of this registration. Check it is typed correctly; MOT and tax remain unverified.",
  RATE_LIMITED: "Too many vehicle checks. Wait a minute and try again.",
  STAFF_ONLY: "Your account cannot use vehicle lookup. Contact your admin.",
  NOT_ASSIGNED_VEHICLE: "You can only check vehicles on your own active jobs.",
  PROFILE_LOOKUP_FAILED: "Vehicle lookup could not confirm your account. Try again shortly.",
  DVLA_AUTH_FAILED: "DVLA lookup is not available (service authentication failed). Contact your admin.",
  DVLA_INVALID_RESPONSE: "DVLA returned an unreadable response. MOT and tax remain unverified.",
  DVLA_ERROR: "DVLA could not check this registration. MOT and tax remain unverified.",
  INTERNAL: "DVLA lookup failed. Please try again.",
};

export function lookupErrorMessage(code: string): string {
  return LOOKUP_ERRORS[code] ?? code;
}

// In-memory only, scoped to the authenticated session. Reuse a recent check
// across booking, job details and pickup; never treat an old snapshot as live.
const RECENT_TTL_MS = 15 * 60_000;
const recent = new Map<string, { at: number; result: VehicleLookupResult }>();
const pending = new Map<string, Promise<VehicleLookupResult>>();
let sessionToken: string | undefined;

export async function lookupVehicle(registration: string, options: { reuseRecent?: boolean; jobId?: string } = {}): Promise<VehicleLookupResult> {
  const { data: sessionData } = await supabase.auth.getSession();
  const accessToken = sessionData.session?.access_token;

  if (sessionToken !== accessToken) {
    recent.clear(); pending.clear(); sessionToken = accessToken;
  }
  if (!accessToken) {
    return { success: false, error: 'Please sign in again before using DVLA lookup.' };
  }

  const reg = registration.replace(/\s+/g, "").toUpperCase();
  // The 15-minute reuse window only saves repeat calls; it is never compliance evidence (the server
  // keeps evidence and its 24-hour reliance limit). Job-bound results are cached per job.
  const key = options.jobId ? `${reg}|${options.jobId}` : reg;
  const hit = recent.get(key);
  if (options.reuseRecent && hit && Date.now() - hit.at < RECENT_TTL_MS) return hit.result;
  const existing = pending.get(key);
  if (existing !== undefined) return existing;
  recent.delete(key);
  const task = fetchVehicle(registration, accessToken, options.jobId).then(result => {
    const matched = result.registration?.replace(/\s+/g, "").toUpperCase() === reg;
    const history = result.motHistory;
    if (sessionToken === accessToken && matched &&
      (result.success || (history?.status === "available" && history.registration?.replace(/\s+/g, "").toUpperCase() === reg))) {
      if (recent.size >= 50) recent.delete(recent.keys().next().value!);
      recent.set(key, { at: Date.now(), result });
    }
    return result;
  }).finally(() => { if (pending.get(key) === task) pending.delete(key); });
  pending.set(key, task);
  return task;
}

async function fetchVehicle(registration: string, accessToken: string, jobId?: string): Promise<VehicleLookupResult> {
  const { data, error } = await supabase.functions.invoke('vehicle-lookup', {
    body: { registration: registration.trim(), ...(jobId ? { jobId } : {}) },
    headers: {
      Authorization: `Bearer ${accessToken}`,
    },
  });

  if (error) {
    // FunctionsHttpError carries the Response; its message never includes the status.
    const context = (error as { context?: unknown }).context;
    const status = context instanceof Response ? context.status : Number(error.message.match(/\b(401|403|429)\b/)?.[1]);
    console.warn('[vehicle-lookup] request failed:', status || error.name);
    if (status === 401) return { success: false, error: 'Please sign in again before using DVLA lookup.' };
    if (status === 403) {
      const body = context instanceof Response ? await context.clone().json().catch(() => null) : null;
      return { success: false, error: lookupErrorMessage(body?.error === 'NOT_ASSIGNED_VEHICLE' ? 'NOT_ASSIGNED_VEHICLE' : 'STAFF_ONLY') };
    }
    if (status === 429) return { success: false, error: lookupErrorMessage('RATE_LIMITED') };
    return { success: false, error: 'DVLA lookup failed. Please try again.' };
  }

  if (data?.error) {
    // Never pass through DVLA fields from a failed response; DVSA history stands alone.
    return {
      success: false,
      error: lookupErrorMessage(String(data.error)),
      ...(typeof data.dvlaStatus === 'string' ? { dvlaStatus: data.dvlaStatus as DvlaStatus } : {}),
      ...(data.registration ? { registration: data.registration } : {}),
      ...(data.motHistory ? { motHistory: data.motHistory } : {}),
      ...(data.compliance ? { compliance: data.compliance, complianceSource: data.complianceSource } : {}),
      ...(data.jobCompliance !== undefined ? { jobCompliance: data.jobCompliance } : {}),
    };
  }

  return data as VehicleLookupResult;
}
