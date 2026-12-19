// DVSA MOT History API v1. No database writes, browser credentials or raw upstream logs.
export type MotDefect = { type: string; text: string; dangerous: boolean };
/** `defectsIncomplete`: some defect entries were unreadable; never read as "no dangerous defect". */
export type MotTest = { completedDate: string; result: string | null; expiryDate: string | null; mileage: number | null; unit: "mi" | "km" | null; defects: MotDefect[] | null; defectsIncomplete?: boolean; testNumber?: string | null; dataSource?: string | null };
export type MotHistory = {
  status: "available" | "not_found" | "not_configured" | "unavailable" | "auth_failed" | "rate_limited" | "invalid_response";
  checkedAt?: string;
  registration?: string;
  /** DVSA OpenAPI v1.10: `NewRegVehicleResponse` has no `motTests` and carries `motTestDueDate`
   *  ("Date the first MOT test is due"); `VehicleWithMotResponse` always has `motTests`. */
  responseKind?: "new_registration" | "with_tests";
  manufactureYear?: string | null;
  make?: string | null;
  model?: string | null;
  firstMotDueDate?: string | null;
  firstUsedDate?: string | null;
  registrationDate?: string | null;
  manufactureDate?: string | null;
  colour?: string | null;
  fuelType?: string | null;
  engineSize?: string | null;
  outstandingRecall?: "yes" | "no" | "unknown";
  tests?: MotTest[] | null;
};
type Config = { apiKey?: string; clientId?: string; clientSecret?: string; scope?: string; tokenUrl?: string };
type Fetcher = typeof fetch;
const endpoint = "https://history.mot.api.gov.uk/v1/trade/vehicles/registration/";
const normalize = (value: string) => value.replace(/\s+/g, "").toUpperCase();
function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}
const string = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;
function day(value: unknown): string | null {
  const s = string(value)?.slice(0, 10);
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const parsed = new Date(s + "T00:00:00Z");
  return Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === s ? s : null;
}
function parseTest(value: unknown): MotTest | null {
  const t = object(value);
  if (!t || !day(t.completedDate)) return null;
  const completedDate = string(t.completedDate)!;
  const unit = string(t.odometerUnit)?.toLowerCase();
  const reading = string(t.odometerResultType)?.toUpperCase();
  const raw = typeof t.odometerValue === "number" ? t.odometerValue : string(t.odometerValue);
  const mileage = raw !== null && /^\d+$/.test(String(raw)) ? Number(raw) : NaN;
  const validMileage = (unit === "mi" || unit === "km") && (reading === "READ" || reading === "OK") && Number.isSafeInteger(mileage) && mileage >= 0;
  // Defect `text`, `type` and `dangerous` are all nullable upstream. A defect with missing text is
  // still kept (a dangerous flag must never be dropped); unreadable entries mark the list incomplete.
  const parsed = Array.isArray(t.defects) ? t.defects.map(d => {
    const o = object(d);
    if (!o) return null;
    const type = string(o.type)?.toUpperCase() ?? "UNKNOWN";
    return { text: string(o.text) ?? "", type, dangerous: o.dangerous === true || type === "DANGEROUS" };
  }) : null;
  const defects = parsed ? parsed.filter((d): d is MotDefect => d !== null) : null;
  return {
    completedDate, result: string(t.testResult)?.toUpperCase() ?? null, expiryDate: day(t.expiryDate),
    mileage: validMileage ? mileage : null, unit: validMileage ? unit as "mi" | "km" : null,
    testNumber: typeof t.motTestNumber === "number" && Number.isSafeInteger(t.motTestNumber) ? String(t.motTestNumber) : string(t.motTestNumber),
    dataSource: string(t.dataSource),
    defects,
    ...(parsed && parsed.some(d => d === null || !d.text) ? { defectsIncomplete: true } : {}),
  };
}
export function parseMotHistory(value: unknown, registration: string, checkedAt: string): MotHistory {
  // Current registration endpoint returns an object. Reject a mismatched VRM, rather than
  // risk attaching another vehicle's history. Missing tests differ from an empty test array.
  const v = object(value);
  if (!v || typeof v.registration !== "string" || normalize(v.registration) !== registration) return { status: "invalid_response" };
  if (v.motTests != null && !Array.isArray(v.motTests)) return { status: "invalid_response" };
  const tests = Array.isArray(v.motTests) ? v.motTests.map(parseTest) : null;
  if (tests?.some(t => t === null)) return { status: "invalid_response" };
  const recall = string(v.hasOutstandingRecall)?.toLowerCase();
  const responseKind = v.motTests == null ? "new_registration" : "with_tests";
  const manufactureYear = string(v.manufactureYear);
  return { status: "available", checkedAt, registration, responseKind, make: string(v.make), model: string(v.model),
    // Only the new-registration variant documents motTestDueDate as the first MOT due date.
    firstMotDueDate: responseKind === "new_registration" ? day(v.motTestDueDate) ?? day(v.firstMotDueDate) : null,
    manufactureYear: manufactureYear && /^\d{4}$/.test(manufactureYear) ? manufactureYear : null,
    firstUsedDate: day(v.firstUsedDate), registrationDate: day(v.registrationDate), manufactureDate: day(v.manufactureDate),
    colour: string(v.primaryColour), fuelType: string(v.fuelType), engineSize: typeof v.engineSize === "number" && Number.isFinite(v.engineSize) ? String(v.engineSize) : string(v.engineSize),
    outstandingRecall: recall === "yes" ? "yes" : recall === "no" ? "no" : "unknown",
    tests: tests ? (tests as MotTest[]).sort((a,b) => b.completedDate.localeCompare(a.completedDate)) : null };
}
export function createDvsaClient(config: Config, fetcher: Fetcher = fetch, now = Date.now) {
  let token: { value: string; expires: number } | undefined;
  let pending: Promise<string> | undefined;
  const inFlight = new Map<string, Promise<MotHistory>>();
  let cooldownUntil = 0;
  function configured() {
    if (!config.apiKey || !config.clientId || !config.clientSecret || !config.scope || !config.tokenUrl) return false;
    try {
      const url = new URL(config.tokenUrl);
      return url.origin === "https://login.microsoftonline.com" && /^\/[^/]+\/oauth2\/v2\.0\/token$/.test(url.pathname) && !url.search && !url.hash && !url.username && !url.password;
    } catch { return false; }
  }
  async function acquire(): Promise<string> {
    if (token && token.expires > now()) return token.value;
    if (pending) return pending;
    pending = (async () => {
      const res = await fetcher(config.tokenUrl!, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(5000),
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
        body: new URLSearchParams({ grant_type: "client_credentials", client_id: config.clientId!, client_secret: config.clientSecret!, scope: config.scope! }),
      });
      if (!res.ok) throw new Error(res.status === 400 || res.status === 401 || res.status === 403 ? "auth_failed" : res.status === 429 ? "rate_limited" : "unavailable");
      const body = object(await res.json());
      const lifetime = Number(body?.expires_in);
      if (!body || !string(body.access_token) || !Number.isFinite(lifetime) || lifetime <= 0) throw new Error("invalid_response");
      token = { value: string(body.access_token)!, expires: now() + Math.max(0, lifetime * 1000 - Math.min(60000, lifetime * 100)) };
      return token.value;
    })();
    try { return await pending; } finally { pending = undefined; }
  }
  async function request(registration: string): Promise<MotHistory> {
    if (!configured()) return { status: "not_configured" };
    if (now() < cooldownUntil) return { status: "rate_limited" };
    try {
      for (let attempt = 0; attempt < 2; attempt++) {
        const access = await acquire();
        const response = await fetcher(endpoint + encodeURIComponent(registration), {
          headers: { Authorization: "Bearer " + access, "X-API-Key": config.apiKey!, Accept: "application/json" },
          redirect: "error", signal: AbortSignal.timeout(5000),
        });
        if (response.ok) {
          const data = await response.json().catch(() => null);
          return parseMotHistory(data, registration, new Date(now()).toISOString());
        }
        if (response.status === 404) return { status: "not_found", checkedAt: new Date(now()).toISOString() };
        if (response.status === 429) {
          const retry = Number(response.headers.get("retry-after"));
          cooldownUntil = now() + (Number.isFinite(retry) && retry > 0 ? Math.min(retry, 86400) * 1000 : 120000);
          return { status: "rate_limited" };
        }
        if (response.status === 401 || response.status === 403) {
          const detail = object(await response.json().catch(() => null));
          const expired = Object.values(detail ?? {}).includes("MOTH-FB-02");
          if (attempt === 0 && (response.status === 401 || expired)) {
            if (token?.value === access) token = undefined;
            continue;
          }
          return { status: "auth_failed" };
        }
        if (response.status >= 500 && attempt === 0) {
          await new Promise(resolve => setTimeout(resolve, 250 + Math.random() * 150));
          continue;
        }
        return { status: "unavailable" };
      }
    } catch (e) {
      const code = e instanceof Error ? e.message : "";
      if (code === "rate_limited") cooldownUntil = now() + 120000;
      if (code === "rate_limited" || code === "auth_failed" || code === "invalid_response") return { status: code };
    }
    return { status: "unavailable" };
  }
  return {
    lookup(reg: string): Promise<MotHistory> {
      const registration = normalize(reg);
      if (!/^[A-Z0-9]{2,8}$/.test(registration)) return Promise.resolve({ status: "invalid_response" });
      const existing = inFlight.get(registration);
      if (existing) return existing;
      // Global in-isolate concurrency guard; existing staff/IP gate also applies.
      if (inFlight.size >= 8) return Promise.resolve({ status: "rate_limited" });
      const task = request(registration).finally(() => inFlight.delete(registration));
      inFlight.set(registration, task);
      return task;
    },
  };
}
