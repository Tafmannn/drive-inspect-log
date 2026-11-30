// Optional server-side DVSA MOT History API adapter. Never log credentials or raw responses.
export type DvsaStatus = "disabled" | "not_configured" | "ok" | "not_found" | "unavailable" | "invalid_response";
type Obj = Record<string, unknown>;
export type DvsaVehicle = {
  registration: string; make: string | null; model: string | null;
  registrationDate: string | null; firstMotDueDate: string | null;
  hasOutstandingRecall: string | null; motTests: { completedDate: string; testResult: string; expiryDate: string | null; odometerValue: string | null; odometerUnit: string | null; defects: { type: string; text: string; dangerous: boolean }[] }[];
};
export type DvsaResult = { status: DvsaStatus; vehicle?: DvsaVehicle; checkedAt?: string };
const obj = (v: unknown): v is Obj => !!v && typeof v === "object" && !Array.isArray(v);
const str = (v: unknown): string | null => typeof v === "string" && v.trim() ? v.trim() : null;
const date = (v: unknown): string | null => {
  const s = str(v);
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return null;
  const d = new Date(s + "T00:00:00Z");
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10) === s ? s : null;
};
const reg = (s: string) => s.replace(/\s+/g, "").toUpperCase();
export function parseDvsaVehicle(raw: unknown, registration: string): DvsaVehicle | null {
  if (!obj(raw) || typeof raw.registration !== "string" || reg(raw.registration) !== reg(registration)) return null;
  if (raw.motTests !== undefined && !Array.isArray(raw.motTests)) return null;
  const tests = Array.isArray(raw.motTests) ? raw.motTests : [];
  const motTests = tests.filter(obj).flatMap(t => {
    const completedDate = str(t.completedDate);
    const testResult = str(t.testResult);
    if (!completedDate || !Number.isFinite(Date.parse(completedDate)) || !testResult) return [];
    const defects = Array.isArray(t.defects) ? t.defects.filter(obj).flatMap(d => {
      const type = str(d.type), text = str(d.text);
      return type && text ? [{ type, text, dangerous: d.dangerous === true }] : [];
    }) : [];
    return [{ completedDate, testResult, expiryDate: date(t.expiryDate),
      odometerValue: str(t.odometerValue) ?? (typeof t.odometerValue === "number" && Number.isFinite(t.odometerValue) ? String(t.odometerValue) : null),
      odometerUnit: str(t.odometerUnit), defects }];
  }).sort((a, b) => Date.parse(b.completedDate) - Date.parse(a.completedDate));
  return { registration: reg(raw.registration), make: str(raw.make), model: str(raw.model),
    registrationDate: date(raw.registrationDate),
    // Accept only an explicit provider date on records without tests. Never infer from model year.
    firstMotDueDate: tests.length === 0 ? date(raw.motTestDueDate) ?? date(raw.firstMotDueDate) : null,
    hasOutstandingRecall: str(raw.hasOutstandingRecall), motTests };
}
type Env = (name: string) => string | undefined;
export function createDvsaLookup(env: Env, request: typeof fetch = fetch) {
  let cached: { value: string; expiresAt: number } | null = null;
  let pending: Promise<string> | null = null;
  return async function lookup(registration: string): Promise<DvsaResult> {
    if (env("DVSA_ENABLED") !== "true") return { status: "disabled" };
    const apiKey = env("DVSA_API_KEY"), clientId = env("DVSA_CLIENT_ID"), clientSecret = env("DVSA_CLIENT_SECRET"), scope = env("DVSA_SCOPE"), tokenUrl = env("DVSA_TOKEN_URL");
    if (!apiKey || !clientId || !clientSecret || !scope || !tokenUrl) return { status: "not_configured" };
    if (!/^https:\/\/login\.microsoftonline\.com\/[a-zA-Z0-9-]+\/oauth2\/v2\.0\/token$/.test(tokenUrl) || scope !== "https://tapi.dvsa.gov.uk/.default") return { status: "not_configured" };
    async function token(): Promise<string> {
      if (cached && cached.expiresAt > Date.now() + 60_000) return cached.value;
      if (!pending) pending = (async () => {
        const response = await request(tokenUrl!, { method: "POST", redirect: "error", headers: { "Content-Type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ grant_type: "client_credentials", client_id: clientId!, client_secret: clientSecret!, scope: scope! }), signal: AbortSignal.timeout(5000) });
        if (!response.ok) throw new Error("Token unavailable");
        const data: unknown = await response.json();
        if (!obj(data) || typeof data.access_token !== "string" || !data.access_token || typeof data.expires_in !== "number" || !Number.isFinite(data.expires_in) || data.expires_in <= 0) throw new Error("Invalid token");
        cached = { value: data.access_token, expiresAt: Date.now() + Math.min(data.expires_in, 3600) * 1000 };
        return cached.value;
      })().finally(() => { pending = null; });
      return pending;
    }
    try {
      const accessToken = await token();
      const response = await request("https://history.mot.api.gov.uk/v1/trade/vehicles/registration/" + encodeURIComponent(reg(registration)), {
        redirect: "error", headers: { Authorization: "Bearer " + accessToken, "X-API-Key": apiKey, Accept: "application/json" }, signal: AbortSignal.timeout(5000) });
      if (response.status === 401 || response.status === 403) cached = null;
      if (response.status === 404) return { status: "not_found" };
      if (!response.ok) return { status: "unavailable" };
      const vehicle = parseDvsaVehicle(await response.json().catch(() => null), registration);
      return vehicle ? { status: "ok", vehicle, checkedAt: new Date().toISOString() } : { status: "invalid_response" };
    } catch { return { status: "unavailable" }; }
  };
}
