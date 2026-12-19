// DVLA Vehicle Enquiry Service (VES) v1. Pure apart from the injected fetcher so the
// mapping is unit-tested under vitest. Never logs the key, raw upstream bodies or
// partial records: on any failure the caller gets an error code and the app must
// treat MOT/tax as unverified.

export type DvlaStatus =
  | "available"
  | "not_found"
  | "not_configured"
  | "auth_failed"
  | "rate_limited"
  | "unavailable"
  | "invalid_response"
  | "bad_request";

export const DVLA_ENDPOINT = "https://driver-vehicle-licensing.api.gov.uk/vehicle-enquiry/v1/vehicles";

/** Error code returned to the app for each failure status (existing codes kept). */
const ERROR_CODE: Record<Exclude<DvlaStatus, "available">, string> = {
  not_found: "Vehicle not found",
  not_configured: "DVLA_NOT_CONFIGURED",
  auth_failed: "DVLA_AUTH_FAILED",
  rate_limited: "DVLA_RATE_LIMITED",
  unavailable: "DVLA_UNAVAILABLE",
  invalid_response: "DVLA_INVALID_RESPONSE",
  bad_request: "DVLA_ERROR",
};

export type DvlaResult = {
  success: boolean;
  dvlaStatus: DvlaStatus;
  error?: string;
  registration?: string;
  make?: string;
  colour?: string;
  year?: string;
  fuelType?: string | null;
  engineCapacity?: number | null;
  taxStatus?: string | null;
  taxDueDate?: string | null;
  motStatus?: string | null;
  motExpiryDate?: string | null;
  markedAsScrapped?: boolean | null;
  markedForExport?: boolean | null;
  monthOfFirstRegistration?: string | null;
  /** VES v1.2.1: differs from monthOfFirstRegistration when first registered outside DVLA. */
  monthOfFirstDvlaRegistration?: string | null;
  /** VES v1.2.1 vehicle type approval category (e.g. M1, N1, N2). */
  typeApproval?: string | null;
  revenueWeight?: number | null;
  checkedAt?: string;
};

const str = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : null);
function isoDay(v: unknown): string | null {
  const s = str(v);
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(s + "T00:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : null;
}

export function dvlaFailure(status: Exclude<DvlaStatus, "available">): DvlaResult {
  return { success: false, dvlaStatus: status, error: ERROR_CODE[status] };
}

/** Maps a VES 200 body to the app's contract; rejects another vehicle's record. */
export function parseDvlaVehicle(vehicle: unknown, registration: string, checkedAt: string): DvlaResult {
  if (!vehicle || typeof vehicle !== "object" || Array.isArray(vehicle)) return dvlaFailure("invalid_response");
  const v = vehicle as Record<string, unknown>;
  const returned = str(v.registrationNumber)?.replace(/\s+/g, "").toUpperCase();
  if (returned && returned !== registration) return dvlaFailure("invalid_response");
  const year = typeof v.yearOfManufacture === "number" && Number.isInteger(v.yearOfManufacture)
    ? String(v.yearOfManufacture)
    : str(v.yearOfManufacture) && /^\d{4}$/.test(str(v.yearOfManufacture)!) ? str(v.yearOfManufacture)!
    : str(v.monthOfFirstRegistration)?.match(/^(\d{4})-\d{2}$/)?.[1] ?? "";
  const engine = typeof v.engineCapacity === "number" && Number.isFinite(v.engineCapacity) && v.engineCapacity > 0 ? v.engineCapacity : null;
  return {
    success: true,
    dvlaStatus: "available",
    registration: returned ?? registration,
    make: (str(v.make) ?? "").toUpperCase(),
    colour: (str(v.colour) ?? "").toUpperCase(),
    year,
    fuelType: str(v.fuelType),
    engineCapacity: engine,
    taxStatus: str(v.taxStatus),
    taxDueDate: isoDay(v.taxDueDate),
    motStatus: str(v.motStatus),
    motExpiryDate: isoDay(v.motExpiryDate) ?? isoDay(v.motExpiry),
    markedAsScrapped: typeof v.markedAsScrapped === "boolean" ? v.markedAsScrapped : null,
    markedForExport: typeof v.markedForExport === "boolean" ? v.markedForExport : null,
    monthOfFirstRegistration: str(v.monthOfFirstRegistration),
    monthOfFirstDvlaRegistration: str(v.monthOfFirstDvlaRegistration),
    typeApproval: str(v.typeApproval),
    revenueWeight: typeof v.revenueWeight === "number" && Number.isFinite(v.revenueWeight) && v.revenueWeight > 0 ? v.revenueWeight : null,
    checkedAt,
  };
}

type Log = (message: string) => void;

export async function lookupDvla(
  registration: string,
  apiKey: string | undefined,
  fetcher: typeof fetch = fetch,
  now: () => number = Date.now,
  log: Log = (m) => console.error(m),
): Promise<DvlaResult> {
  if (!apiKey) {
    log("DVLA lookup skipped: DVLA_VES_API_KEY not configured");
    return dvlaFailure("not_configured");
  }
  let res: Response;
  try {
    res = await fetcher(DVLA_ENDPOINT, {
      method: "POST",
      headers: { "x-api-key": apiKey, "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify({ registrationNumber: registration }),
      redirect: "error",
      signal: AbortSignal.timeout(8_000),
    });
  } catch (e: unknown) {
    log("DVLA unreachable: " + (e instanceof Error ? e.name : "error"));
    return dvlaFailure("unavailable");
  }
  if (!res.ok) {
    // Status code only — the body can echo request details.
    log("DVLA lookup failed: HTTP " + res.status);
    await res.body?.cancel().catch(() => {});
    if (res.status === 404) return dvlaFailure("not_found");
    if (res.status === 401 || res.status === 403) return dvlaFailure("auth_failed");
    if (res.status === 429) return dvlaFailure("rate_limited");
    if (res.status >= 500) return dvlaFailure("unavailable");
    return dvlaFailure("bad_request");
  }
  const body = await res.json().catch(() => null);
  const parsed = parseDvlaVehicle(body, registration, new Date(now()).toISOString());
  if (!parsed.success) log("DVLA returned an unreadable or mismatched record");
  return parsed;
}
