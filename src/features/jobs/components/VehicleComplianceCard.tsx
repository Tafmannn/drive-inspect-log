import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useState, useRef, useEffect, type ReactNode } from "react";
import { ShieldCheck, RefreshCw, CheckCircle2, AlertTriangle, XCircle, HelpCircle, Car, ChevronDown, Truck } from "lucide-react";
import { MotHistoryPanel } from "./MotHistoryPanel";
import { Button } from "@/components/ui/button";
import { lookupVehicle, type VehicleLookupResult, type DvlaStatus } from "@/lib/vehicleLookupApi";
import { complianceNotices, resolveMot, normalizeRegistration, todayInUk, dateOnly, type ComplianceSeverity } from "@/lib/vehicleCompliance";
import { resolveVehicleIdentity, type VehicleIdentity } from "@/lib/vehicleIdentity";
import { historyWarnings } from "@/lib/motHistory";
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
  if (!dateOnly(value)) return null;
  const [y, m, d] = value!.slice(0, 10).split("-");
  return `${d}/${m}/${y}`;
}
const timeUk = (iso?: string | null) => iso && Number.isFinite(Date.parse(iso))
  ? new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) + " UK"
  : null;

function motPresentation(status?: string | null, expiry?: string | null): { tone: Tone; label: string } {
  const s = status?.trim().toLowerCase(), date = dateOnly(expiry), today = todayInUk();
  if (s === "not valid") return { tone: "bad", label: "Not valid" };
  if (date && date < today) return { tone: "bad", label: "Expired" };
  if (s !== "valid" || !date) return { tone: "neutral", label: "Unverified" };
  return { tone: (Date.parse(date) - Date.parse(today)) / 86400000 <= 7 ? "warn" : "good", label: "Valid" };
}
function taxTone(status: string | null | undefined): Tone {
  return status?.trim().toLowerCase() === "sorn" ? "warn" : "neutral";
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
  return <div className="min-w-0 space-y-1" aria-label="Vehicle identity" role="group">
    <p className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider font-semibold text-muted-foreground"><Car className="h-4 w-4 text-primary" aria-hidden="true" />Vehicle identity</p>
    <p className="text-lg font-semibold leading-tight break-words">{identity.conflicts.length ? "Identity requires review" : [identity.make?.value, identity.model?.value].filter(Boolean).join(" ") || "Vehicle details incomplete"}</p>
    <p className="text-xs text-muted-foreground">{rows.slice(2).map(r => r[1]).filter(Boolean).join(" · ")}</p>
    <details className="group">
      <summary className="flex cursor-pointer items-center gap-1 text-xs font-medium text-primary py-1.5 list-none">Identity sources <ChevronDown className="h-3.5 w-3.5 group-open:rotate-180" /></summary>
      <dl className="grid grid-cols-2 gap-2 pt-1">
        {rows.map(([label, value, source]) => <div key={label} className="min-w-0">
          <dt className="text-[11px] text-muted-foreground">{label}</dt>
          <dd className="text-xs font-medium break-words">{value ?? "Not supplied"} {source && <span className="text-muted-foreground font-normal">{source}</span>}</dd>
        </div>)}
      </dl>
    </details>
    {identity.conflicts.map(c => <p key={c} className="flex gap-1.5 text-xs text-foreground"><AlertTriangle className="h-4 w-4 shrink-0 text-warning" aria-hidden="true" /><span><span className="font-semibold">Review — </span>{c}</span></p>)}
  </div>;
}

export function VehicleComplianceSummary({ registration, result, earliestDelivery, collectionMiles }: Readonly<{ registration: string; result: VehicleLookupResult | null; earliestDelivery?: string | null; collectionMiles?: string }>) {
  const online = useOnlineStatus();
  const sameVehicle = !!result?.registration && normalizeRegistration(result.registration) === normalizeRegistration(registration);
  const valid = result?.success && sameVehicle ? result : null;
  const returnedHistory = result?.motHistory;
  const history = sameVehicle
    && (returnedHistory?.status !== "available" || (returnedHistory.registration && normalizeRegistration(returnedHistory.registration) === normalizeRegistration(registration))) ? returnedHistory : undefined;
  const notices = complianceNotices(result, registration, earliestDelivery);
  const resolvedMot = resolveMot(result, registration);
  const identity = resolveVehicleIdentity(sameVehicle ? result : null, registration);
  const dvlaState: [Tone, string] = valid ? DVLA_STATE.available : sameVehicle && result?.dvlaStatus ? DVLA_STATE[result.dvlaStatus] : ["neutral", "Not verified"];
  const motExpiry = ukDisplayDate(resolvedMot.expiry);
  const taxDue = ukDisplayDate(valid?.taxDueDate);
  const mot = motPresentation(resolvedMot.status, resolvedMot.expiry);
  const stop = notices.some(n => n.severity === "stop");
  const review = notices.some(n => n.severity === "review" && n.area !== "tax") || identity.conflicts.length > 0 || !online;
  const trade = ["untaxed", "not taxed for on road use"].includes(valid?.taxStatus?.trim().toLowerCase() ?? "");
  return (
    <section className="rounded-xl border border-border bg-card p-3 space-y-3 min-w-0" aria-label="Vehicle lookup results">
      <IdentityGrid identity={identity} />
      <div className={`rounded-lg border p-3 space-y-1 ${TONE_CLASS[mot.tone]}`} aria-label="MOT status">
        <div className="flex items-start justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-wide">MOT status{resolvedMot.source ? ` · ${resolvedMot.source}` : ""}</p>
          {stop ? <StatusPill tone="bad">Do not dispatch</StatusPill> : review ? <StatusPill tone="warn">Review required</StatusPill> : null}
        </div>
        <div className="flex items-center gap-2"><span className="text-xl font-bold">{mot.label}</span><span className="text-xs">{motExpiry ? "Expires " + motExpiry : "Expiry not available"}</span></div>
      </div>
      {!online && <p className="text-xs font-medium text-warning">Offline — displayed information is from the previous check, not live verification.</p>}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3">
        <div><p className="text-xs text-muted-foreground">Road tax</p><p className="text-sm font-semibold">{valid?.taxStatus || "Unverified"}</p></div>
        <span className="text-xs text-muted-foreground">{taxDue ? "Due " + taxDue : "Due date not available"}</span>
        {taxTone(valid?.taxStatus) === "warn" && <StatusPill tone="warn">Review</StatusPill>}
      </div>
      {trade && <div className="flex items-start gap-2 rounded-lg border border-primary/20 bg-primary/5 p-3"><Truck className="h-4 w-4 mt-0.5 shrink-0 text-primary" aria-hidden="true" /><div><p className="text-sm font-semibold text-primary">Trade plate movement</p><p className="text-xs text-muted-foreground">Use valid trade plates for the authorised journey.</p></div></div>}
      <div aria-live="polite" className="space-y-2">
        {notices.filter(n => !(trade && n.message.startsWith("Trade plate movement:"))).map(n => <p key={n.message} className={`text-xs leading-relaxed ${n.severity === "stop" ? "rounded-lg border border-destructive/30 bg-destructive/10 p-2 text-destructive font-semibold" : n.severity === "review" ? "rounded-lg border border-warning/30 bg-warning/10 p-2 text-foreground" : "text-muted-foreground"}`}>{noticePrefix(n.severity)}{n.message}</p>)}
      </div>
      {history && <MotHistoryPanel history={history} collectionMiles={collectionMiles} />}
      <ul className="space-y-1.5 border-t border-border pt-2" aria-label="Independent verification">
        <ProviderRow name="DVLA" role="Road tax & vehicle identity" state={dvlaState} at={valid ? timeUk(valid.checkedAt) ?? "No verified timestamp" : "No verified timestamp"} />
        <ProviderRow name="DVSA" role="MOT status & history" state={history ? DVSA_STATE[history.status] : ["neutral", "Not checked"]} at={history?.status === "available" ? timeUk(history.checkedAt) : null} />
      </ul>
      <p className="text-[11px] leading-relaxed text-muted-foreground">Always verify insurance, roadworthiness and authorised trade plate use independently.</p>
    </section>
  );
}

/** Compact, read-only status for the booking workspace; no new compliance rules. */
export function CompactVehicleStatus({ registration, result }: Readonly<{ registration: string; result: VehicleLookupResult | null }>) {
  const online = useOnlineStatus();
  const matched = !!result?.registration && normalizeRegistration(result.registration) === normalizeRegistration(registration);
  const valid = matched && result?.success ? result : null;
  const resolvedMot = resolveMot(result, registration);
  const mot = motPresentation(resolvedMot.status, resolvedMot.expiry);
  const notices = complianceNotices(result, registration);
  const identity = resolveVehicleIdentity(matched ? result : null, registration);
  const history = matched && result?.motHistory?.status === "available" && normalizeRegistration(result.motHistory.registration ?? "") === normalizeRegistration(registration) ? result.motHistory : null;
  return <div className="space-y-2 mt-2 text-xs" aria-label="Vehicle check summary">
    <div className="flex flex-wrap items-center gap-2">
      <StatusPill tone={mot.tone}>MOT {mot.label}{resolvedMot.source ? " (" + resolvedMot.source + ")" : ""}{ukDisplayDate(resolvedMot.expiry) ? " · " + ukDisplayDate(resolvedMot.expiry) : ""}</StatusPill>
      <StatusPill tone={taxTone(valid?.taxStatus)}>Tax: {valid?.taxStatus || "Unverified"}</StatusPill>
    </div>
    {notices.filter(n => n.severity !== "info").map(n => <p key={n.message} className={n.severity === "stop" ? "rounded-md bg-destructive/10 border border-destructive/30 p-2 font-semibold text-destructive" : "text-warning font-medium"}>{noticePrefix(n.severity)}{n.message}</p>)}
    {["untaxed", "not taxed for on road use"].includes(valid?.taxStatus?.trim().toLowerCase() ?? "") && <p className="text-muted-foreground">Trade plate movement · Use valid trade plates for the authorised journey.</p>}
    {identity.conflicts.map(message => <p key={message} className="text-warning">Review — {message}</p>)}
    {!online && <p className="text-warning">Offline — displayed information is not live verification.</p>}
    {history?.outstandingRecall === "yes" && <p className="text-warning">Outstanding safety recall reported. Confirm details with the manufacturer.</p>}
    {history?.outstandingRecall === "unknown" && <p className="text-muted-foreground">Recall status unverified.</p>}
    {history && historyWarnings(history).map(message => <p key={message} className="text-warning">{message}</p>)}
    {matched && result?.motHistory?.status !== "available" && <p className="text-muted-foreground">DVSA history not verified.</p>}
    <p className="text-muted-foreground">Verify insurance, roadworthiness and authorised trade plate use independently.</p>
  </div>;
}

export function VehicleComplianceCard({ registration, earliestDelivery, collectionMiles, autoCheck = false, compact = false }: Readonly<{ registration: string; earliestDelivery?: string | null; collectionMiles?: string; autoCheck?: boolean; compact?: boolean }>) {
  const online = useOnlineStatus();
  const [expanded, setExpanded] = useState(false);
  const [result, setResult] = useState<VehicleLookupResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const autoChecked = useRef<string | null>(null);
  const currentReg = useRef(registration);
  currentReg.current = registration;
  async function refresh(reuseRecent = false) {
    if (inFlight.current) return;
    const reg = normalizeRegistration(registration);
    inFlight.current = true;
    setBusy(true); setError(""); setResult(null);
    try {
      const next = await lookupVehicle(registration, { reuseRecent });
      if (normalizeRegistration(currentReg.current) !== reg) return;
      const matches = !!next.registration && normalizeRegistration(next.registration) === reg;
      if (matches) setResult(next);
      const dvsaMatched = matches && next.motHistory?.status === "available" && normalizeRegistration(next.motHistory.registration ?? "") === reg;
      if (!matches || (!next.success && !dvsaMatched)) setError(next.error || "Vehicle lookup could not verify this registration.");
    } catch { setError("Vehicle lookup unavailable. Try again or verify manually."); }
    finally { inFlight.current = false; setBusy(false); }
  }
  useEffect(() => {
    const reg = normalizeRegistration(registration);
    if (!autoCheck || !online || !reg || autoChecked.current === reg || inFlight.current) return;
    autoChecked.current = reg;
    void refresh(true);
    // One automatic check per registration while mounted, no polling.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [autoCheck, online, registration, busy]);
  const waiting = autoCheck && online && !!registration.trim() && autoChecked.current !== normalizeRegistration(registration);
  if (compact && !expanded) {
    const matched = !!result?.registration && normalizeRegistration(result.registration) === normalizeRegistration(registration);
    const resolved = resolveMot(result, registration);
    const mot = motPresentation(resolved.status, resolved.expiry);
    const notices = complianceNotices(result, registration, earliestDelivery);
    const stop = notices.filter(n => n.severity === "stop");
    const motReview = notices.filter(n => n.severity === "review" && n.area !== "tax");
    const conflicts = resolveVehicleIdentity(matched ? result : null, registration).conflicts;
    const history = matched && result?.motHistory?.status === "available" && normalizeRegistration(result.motHistory.registration ?? "") === normalizeRegistration(registration) ? result.motHistory : null;
    const historyIssues = history ? historyWarnings(history) : [];
    const review = motReview.length > 0 || conflicts.length > 0 || historyIssues.length > 0 || history?.outstandingRecall === "yes" || !online;
    const tone: Tone = stop.length ? "bad" : review ? "warn" : mot.tone;
    const Icon = TONE_ICON[tone];
    return <section aria-label="Vehicle compliance" className="space-y-2">
      <button type="button" aria-expanded={false} onClick={() => setExpanded(true)} className={`w-full text-left min-h-11 rounded-xl border px-3 py-2.5 flex items-center gap-2 ${busy || waiting ? TONE_CLASS.neutral : TONE_CLASS[tone]}`}>
        <Icon className="h-5 w-5 shrink-0" aria-hidden />
        <span className="flex-1 min-w-0">
          <span className="block text-sm font-semibold">{busy || waiting ? "Checking MOT…" : `MOT ${mot.label.toLowerCase()}${resolved.source ? " · " + resolved.source : ""}`}</span>
          {!busy && !waiting && <span className="block text-xs">{stop.length ? "Do not dispatch" : review ? "Review required" : ukDisplayDate(resolved.expiry) ? "Expires " + ukDisplayDate(resolved.expiry) : "View verification"}</span>}
        </span>
        <span className="text-xs shrink-0">Details</span><ChevronDown className="h-4 w-4 shrink-0" />
      </button>
      {!busy && !waiting && <>
        {stop.map(n => <p key={n.message} role="alert" className="rounded-lg bg-destructive/10 p-2 text-xs font-medium text-destructive">{n.message}</p>)}
        <button type="button" className="flex min-h-11 w-full items-center gap-2 rounded-xl border border-border bg-card px-3 text-left text-sm" onClick={() => setExpanded(true)}>
          <Truck className="h-4 w-4 shrink-0 text-muted-foreground" /> <span className="flex-1">Road tax · {matched && result?.success ? result.taxStatus || "Unverified" : "Unverified"} (DVLA)</span><ChevronDown className="h-4 w-4 text-muted-foreground" />
        </button>
        {error && <p className="text-xs text-destructive" role="alert">{error}</p>}
      </>}
    </section>;
  }
  return <section className="rounded-xl border border-border bg-card p-4 space-y-3 min-w-0" aria-label="Vehicle compliance">
    <div className="flex items-center justify-between gap-2">
      <h2 className="text-sm font-semibold flex items-center gap-2"><ShieldCheck className="h-4 w-4" />Vehicle compliance</h2>
      <Button type="button" size="sm" variant="outline" disabled={busy || !registration.trim() || !online} onClick={() => void refresh()}><RefreshCw className={`h-4 w-4 mr-1 ${busy ? "animate-spin" : ""}`} />{busy ? "Checking…" : "Check vehicle"}</Button>
    </div>
    {compact && <Button type="button" variant="ghost" className="min-h-11 w-full" onClick={() => setExpanded(false)}>Hide compliance details</Button>}
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    {busy || waiting ? <p role="status" className="text-xs text-muted-foreground">Checking MOT and road tax…</p> : <VehicleComplianceSummary registration={registration} result={result} earliestDelivery={earliestDelivery} collectionMiles={collectionMiles} />}
  </section>;
}
