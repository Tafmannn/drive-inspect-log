import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useState, useRef, type ReactNode } from "react";
import { ShieldCheck, RefreshCw, CheckCircle2, AlertTriangle, XCircle, HelpCircle, Car } from "lucide-react";
import { MotHistoryPanel } from "./MotHistoryPanel";
import { Button } from "@/components/ui/button";
import { lookupVehicle, type VehicleLookupResult, type DvlaStatus } from "@/lib/vehicleLookupApi";
import { complianceNotices, normalizeRegistration, todayInUk, type ComplianceSeverity } from "@/lib/vehicleCompliance";
import { resolveVehicleIdentity, type VehicleIdentity } from "@/lib/vehicleIdentity";
import type { MotHistory } from "@/lib/motHistory";

function noticePrefix(severity: ComplianceSeverity) {
  if (severity === "stop") return "Do not drive — ";
  if (severity === "review") return "Review — ";
  return "";
}

export type Tone = "good" | "warn" | "bad" | "neutral";
const TONE_CLASS: Record<Tone, string> = {
  good: "border-success/30 bg-success/10 text-success",
  warn: "border-warning/40 bg-warning/10 text-warning",
  bad: "border-destructive/30 bg-destructive/10 text-destructive",
  neutral: "border-border bg-muted text-muted-foreground",
};
const TONE_ICON: Record<Tone, typeof CheckCircle2> = { good: CheckCircle2, warn: AlertTriangle, bad: XCircle, neutral: HelpCircle };

/** Status chip: icon + text, so meaning never depends on colour alone. */
export function StatusPill({ tone, children }: Readonly<{ tone: Tone; children: ReactNode }>) {
  const Icon = TONE_ICON[tone];
  return <span className={`inline-flex max-w-full items-center gap-1 rounded-full border px-2 py-0.5 text-xs font-semibold ${TONE_CLASS[tone]}`}>
    <Icon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span className="min-w-0 break-words">{children}</span>
  </span>;
}

/** dd/mm/yyyy for a strict ISO calendar date; anything else is shown as unavailable. */
function ukDisplayDate(value?: string | null): string | null {
  if (!value || !/^\d{4}-\d{2}-\d{2}/.test(value)) return null;
  const [y, m, d] = value.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}
const timeUk = (iso?: string | null) => iso && Number.isFinite(Date.parse(iso))
  ? new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) + " UK"
  : null;

function motTone(status: string | null | undefined, expiry: string | null | undefined, today = todayInUk()): Tone {
  const s = status?.trim().toLowerCase();
  if (s === "not valid" || (expiry && /^\d{4}-\d{2}-\d{2}$/.test(expiry) && expiry < today)) return "bad";
  if (s === "valid") return "good";
  return "neutral";
}
function taxTone(status: string | null | undefined): Tone {
  const s = status?.trim().toLowerCase();
  if (s === "taxed") return "good";
  if (s === "untaxed" || s === "sorn" || s === "not taxed for on road use") return "warn";
  return "neutral";
}

const DVLA_STATE: Record<DvlaStatus, [Tone, string]> = {
  available: ["good", "Verified"], not_found: ["warn", "No record"], not_configured: ["neutral", "Not configured"],
  auth_failed: ["bad", "Authentication failed"], rate_limited: ["warn", "Rate limited"], unavailable: ["warn", "Unavailable"],
  invalid_response: ["warn", "Unreadable response"], bad_request: ["warn", "Request rejected"],
};
const DVSA_STATE: Record<MotHistory["status"], [Tone, string]> = {
  available: ["good", "History retrieved"], not_found: ["warn", "No record"], not_configured: ["neutral", "Not configured"],
  auth_failed: ["bad", "Authentication failed"], rate_limited: ["warn", "Rate limited"], unavailable: ["warn", "Unavailable"],
  invalid_response: ["warn", "Unverified response"],
};

function ProviderRow({ name, role, state, at }: Readonly<{ name: string; role: string; state: [Tone, string]; at: string | null }>) {
  return <li className="flex flex-wrap items-center gap-x-2 gap-y-1 min-w-0">
    <span className="text-xs font-semibold w-11 shrink-0">{name}</span>
    <StatusPill tone={state[0]}>{state[1]}</StatusPill>
    <span className="text-xs text-muted-foreground">{role}{at ? ` · ${at}` : ""}</span>
  </li>;
}

function IdentityGrid({ identity }: Readonly<{ identity: VehicleIdentity }>) {
  const rows: [string, string | undefined, string | undefined][] = [
    ["Make", identity.make?.value, identity.make?.source],
    ["Model", identity.model?.value, identity.model?.source],
    ["Colour", identity.colour?.value, identity.colour?.source],
    ["Year", identity.year?.value, identity.year?.source],
    ["Fuel", identity.fuelType?.value, identity.fuelType?.source],
    ["Engine", identity.engineCapacity ? `${identity.engineCapacity.value.toLocaleString("en-GB")} cc` : undefined, identity.engineCapacity?.source],
  ];
  if (!rows.some(r => r[1])) return null;
  return <div className="rounded-lg border border-border p-3 min-w-0" aria-label="Vehicle identity" role="group">
    <p className="flex items-center gap-1.5 text-xs font-semibold text-foreground"><Car className="h-3.5 w-3.5 text-primary" aria-hidden="true" />Vehicle identity</p>
    <dl className="mt-2 grid grid-cols-2 sm:grid-cols-3 gap-x-3 gap-y-2">
      {rows.map(([label, value, source]) => <div key={label} className="min-w-0">
        <dt className="text-[11px] uppercase tracking-wide text-muted-foreground">{label}</dt>
        <dd className="text-sm font-medium break-words">{value ?? <span className="text-muted-foreground font-normal">Not supplied</span>}
          {value && source && <span className="ml-1 text-[10px] font-normal text-muted-foreground">{source}</span>}</dd>
      </div>)}
    </dl>
    {identity.conflicts.map(c => <p key={c} className="mt-2 flex gap-1.5 text-xs text-foreground"><AlertTriangle className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" /><span><span className="font-semibold">Review — </span>{c}</span></p>)}
  </div>;
}

export function VehicleComplianceSummary({ registration, result, earliestDelivery, collectionMiles }: Readonly<{ registration: string; result: VehicleLookupResult | null; earliestDelivery?: string | null; collectionMiles?: string }>) {
  const online = useOnlineStatus();
  const sameVehicle = !!result?.registration && normalizeRegistration(result.registration) === normalizeRegistration(registration);
  const valid = result?.success && sameVehicle ? result : null;
  const returnedHistory = result?.motHistory;
  const history = sameVehicle
    && (returnedHistory?.status !== "available" || (returnedHistory.registration && normalizeRegistration(returnedHistory.registration) === normalizeRegistration(registration))) ? returnedHistory : undefined;
  const notices = complianceNotices(valid, registration, earliestDelivery);
  const identity = resolveVehicleIdentity(sameVehicle ? result : null, registration);
  const dvlaState: [Tone, string] = valid ? DVLA_STATE.available : sameVehicle && result?.dvlaStatus ? DVLA_STATE[result.dvlaStatus] : ["neutral", "Not verified"];
  const motExpiry = ukDisplayDate(valid?.motExpiryDate);
  const taxDue = ukDisplayDate(valid?.taxDueDate);
  return (
    <div className="space-y-2 min-w-0">
      {!online && <p className="text-xs font-medium text-warning">Offline — displayed information is from the previous check, not live verification.</p>}
      <IdentityGrid identity={identity} />
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-lg border border-border p-3 min-w-0 space-y-1">
          <p className="text-xs text-muted-foreground">MOT</p>
          <StatusPill tone={valid ? motTone(valid.motStatus, valid.motExpiryDate) : "neutral"}>{valid?.motStatus || "Unverified"}</StatusPill>
          <p className="text-xs text-muted-foreground">{motExpiry ? "Expires " + motExpiry : "Expiry not available"}</p>
        </div>
        <div className="rounded-lg border border-border p-3 min-w-0 space-y-1">
          <p className="text-xs text-muted-foreground">Road tax</p>
          <StatusPill tone={valid ? taxTone(valid.taxStatus) : "neutral"}>{valid?.taxStatus || "Unverified"}</StatusPill>
          <p className="text-xs text-muted-foreground">{taxDue ? "Due " + taxDue : "Due date not available"}</p>
        </div>
      </div>
      <ul className="space-y-1.5 rounded-lg border border-border p-3" aria-label="Independent verification">
        <ProviderRow name="DVLA" role="Tax & MOT status" state={dvlaState} at={valid ? timeUk(valid.checkedAt) ?? "No verified timestamp" : "No verified timestamp"} />
        <ProviderRow name="DVSA" role="Model & MOT history" state={history ? DVSA_STATE[history.status] : ["neutral", "Not checked"]} at={history?.status === "available" ? timeUk(history.checkedAt) : null} />
      </ul>
      <div aria-live="polite" className="space-y-1">
        {notices.map(n => <p key={n.message} className={`text-xs leading-relaxed ${n.severity === "stop" ? "text-destructive font-semibold" : "text-foreground"}`}>{noticePrefix(n.severity)}{n.message}</p>)}
      </div>
      {history && <MotHistoryPanel history={history} collectionMiles={collectionMiles} />}
      <p className="text-xs text-muted-foreground">Always verify insurance, roadworthiness and authorised trade plate use independently.</p>
    </div>
  );
}

export function VehicleComplianceCard({ registration, earliestDelivery, collectionMiles }: Readonly<{ registration: string; earliestDelivery?: string | null; collectionMiles?: string }>) {
  const online = useOnlineStatus();
  const [result, setResult] = useState<VehicleLookupResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  async function refresh() {
    if (inFlight.current) return;
    inFlight.current = true;
    setBusy(true); setError(""); setResult(null);
    try {
      const next = await lookupVehicle(registration);
      if (next.registration && normalizeRegistration(next.registration) === normalizeRegistration(registration)) setResult(next);
      if (!next.success || !next.registration || normalizeRegistration(next.registration) !== normalizeRegistration(registration)) setError(next.error || "DVLA could not verify this registration.");
    } catch { setError("DVLA lookup unavailable. Try again or verify manually."); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <section className="rounded-xl border border-border bg-card p-4 space-y-3 min-w-0" aria-label="Vehicle compliance">
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-sm font-semibold flex items-center gap-2"><ShieldCheck className="h-4 w-4" />Vehicle compliance</h2>
      <Button type="button" size="sm" variant="outline" disabled={busy || !registration.trim() || !online} onClick={refresh}><RefreshCw className={`h-4 w-4 mr-1 ${busy ? "animate-spin" : ""}`} />{busy ? "Checking…" : "Check vehicle"}</Button>
    </div>
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    <VehicleComplianceSummary registration={registration} result={result} earliestDelivery={earliestDelivery} collectionMiles={collectionMiles} />
  </section>;
}
