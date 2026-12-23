import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useState, useRef, useEffect, type ReactNode } from "react";
import { ShieldCheck, RefreshCw, CheckCircle2, AlertTriangle, XCircle, HelpCircle, Car, ChevronDown, Truck } from "lucide-react";
import { DriverMotBanner } from "./DriverMotBanner";
import { MotHistoryPanel } from "./MotHistoryPanel";
import { Button } from "@/components/ui/button";
import { lookupVehicle, type VehicleLookupResult, type DvlaStatus } from "@/lib/vehicleLookupApi";
import { complianceNotices, normalizeRegistration, type ComplianceNotice, type ComplianceSeverity } from "@/lib/vehicleCompliance";
import { lookupMotView, viewNotices, statusText, statusTone, decisionText, ukDisplayDate, type MotView } from "@/features/jobs/lib/motView";
import { resolveVehicleIdentity, type VehicleIdentity } from "@/lib/vehicleIdentity";
import { historyWarnings } from "@/lib/motHistory";
import type { MotHistory } from "@/lib/motHistory";
import { InlineError } from "@/components/ui-kit/InlineError";

function noticePrefix(severity: ComplianceSeverity, message = "") {
  if (message.startsWith("Do not drive")) return "";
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

const timeUk = (iso?: string | null) => iso && Number.isFinite(Date.parse(iso))
  ? new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" }) + " UK"
  : null;

const sameReg = (a?: string | null, b?: string | null) => !!a && !!b && normalizeRegistration(a) === normalizeRegistration(b);

/** Expiry/first-test line. First MOT due dates are admin information (brief §6.13). */
function coverLine(view: MotView): string | null {
  const expiry = ukDisplayDate(view.certificateExpiry);
  if (expiry) return "Expires " + expiry;
  if (view.motStatus === "exempt" && view.audience === "admin") {
    const due = ukDisplayDate(view.firstMotDueDate);
    return due ? "First MOT due " + due : "First MOT due date not available";
  }
  return view.audience === "driver" ? null : "Expiry not available";
}
const compactStatus = (view: MotView) => view.motStatus === "exempt" ? statusText(view) : "MOT " + statusText(view).toLowerCase();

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

function noticeClass(severity: ComplianceSeverity) {
  if (severity === "stop") return "rounded-lg border border-destructive/30 bg-destructive/10 p-2 text-destructive font-semibold";
  if (severity === "review") return "rounded-lg border border-warning/30 bg-warning/10 p-2 text-foreground";
  if (severity === "warn") return "text-warning font-medium";
  return "text-muted-foreground";
}

export function VehicleComplianceSummary({ registration, result, earliestDelivery, collectionMiles }: Readonly<{ registration: string; result: VehicleLookupResult | null; earliestDelivery?: string | null; collectionMiles?: string }>) {
  const online = useOnlineStatus();
  const sameVehicle = sameReg(result?.registration, registration);
  const valid = result?.success && sameVehicle ? result : null;
  const returnedHistory = result?.motHistory;
  const history = sameVehicle
    && (returnedHistory?.status !== "available" || sameReg(returnedHistory.registration, registration)) ? returnedHistory : undefined;
  const view = lookupMotView(result, registration, earliestDelivery);
  const notices: ComplianceNotice[] = complianceNotices(result, registration, earliestDelivery, undefined, viewNotices(view));
  const identity = resolveVehicleIdentity(sameVehicle ? result : null, registration);
  const dvlaState: [Tone, string] = valid ? DVLA_STATE.available : sameVehicle && result?.dvlaStatus ? DVLA_STATE[result.dvlaStatus] : ["neutral", "Not verified"];
  const taxDue = ukDisplayDate(valid?.taxDueDate);
  const tone = statusTone(view);
  const stop = view.movementDecision === "blocked";
  const review = view.movementDecision === "review_required" || identity.conflicts.length > 0 || !online;
  const trade = ["untaxed", "not taxed for on road use"].includes(valid?.taxStatus?.trim().toLowerCase() ?? "");
  const cover = coverLine(view);
  return (
    <section className="rounded-xl border border-border bg-card p-3 space-y-3 min-w-0" aria-label="Vehicle lookup results">
      <IdentityGrid identity={identity} />
      <div className={`rounded-lg border p-3 space-y-1 ${TONE_CLASS[tone]}`} aria-label="MOT status">
        <div className="flex items-start justify-between gap-2">
          <p className="text-xs font-semibold uppercase tracking-wide">MOT status{view.source ? ` · ${view.source}` : ""}</p>
          {stop ? <StatusPill tone="bad">{view.audience === "driver" ? "Do not drive" : "Do not dispatch"}</StatusPill> : review ? <StatusPill tone="warn">Review required</StatusPill> : null}
        </div>
        <div className="flex flex-wrap items-center gap-x-2"><span className="text-xl font-bold">{statusText(view)}</span>{cover && <span className="text-xs">{cover}</span>}</div>
        {view.resolved && <p className="text-xs font-medium">{decisionText(view)}</p>}
        {view.evidenceStatus === "cached_evidence" && <p className="text-xs">Live check failed — showing the last verified check{timeUk(view.verifiedAt) ? ` (${timeUk(view.verifiedAt)})` : ""}.</p>}
      </div>
      {!online && <p className="text-xs font-medium text-warning">Offline — displayed information is from the previous check, not live verification.</p>}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border p-3">
        <div><p className="text-xs text-muted-foreground">Road Tax</p><p className="text-sm font-semibold">{valid?.taxStatus || "Unverified"}</p></div>
        <span className="text-xs text-muted-foreground">{taxDue ? "Due " + taxDue : "Due date not available"}</span>
        {taxTone(valid?.taxStatus) === "warn" && <StatusPill tone="warn">Review</StatusPill>}
      </div>
      {trade && <div className="flex items-start gap-2 rounded-lg border border-primary/20 bg-primary/5 p-3"><Truck className="h-4 w-4 mt-0.5 shrink-0 text-primary" aria-hidden="true" /><div><p className="text-sm font-semibold text-primary">Trade plate movement</p><p className="text-xs text-muted-foreground">Use valid trade plates for the authorised journey.</p></div></div>}
      <div aria-live="polite" className="space-y-2">
        {notices.filter(n => !(trade && n.message.startsWith("Trade plate movement:"))).map(n => <p key={n.message} className={`text-xs leading-relaxed ${noticeClass(n.severity)}`}>{noticePrefix(n.severity, n.message)}{n.message}</p>)}
      </div>
      {history && <MotHistoryPanel history={history} collectionMiles={collectionMiles} />}
      <ul className="space-y-1.5 border-t border-border pt-2" aria-label="Independent verification">
        <ProviderRow name="DVLA" role="Road Tax & vehicle identity" state={dvlaState} at={valid ? timeUk(valid.checkedAt) ?? "No verified timestamp" : "No verified timestamp"} />
        <ProviderRow name="DVSA" role="MOT status & history" state={history ? DVSA_STATE[history.status] : ["neutral", "Not checked"]} at={history?.status === "available" ? timeUk(history.checkedAt) : null} />
      </ul>
      <p className="text-[11px] leading-relaxed text-muted-foreground">Always verify insurance, roadworthiness and authorised trade plate use independently.</p>
    </section>
  );
}

/** Compact, read-only status for the booking workspace; no new compliance rules. */
export function CompactVehicleStatus({ registration, result }: Readonly<{ registration: string; result: VehicleLookupResult | null }>) {
  const online = useOnlineStatus();
  const matched = sameReg(result?.registration, registration);
  const valid = matched && result?.success ? result : null;
  const view = lookupMotView(result, registration);
  const notices = complianceNotices(result, registration, undefined, undefined, viewNotices(view));
  const identity = resolveVehicleIdentity(matched ? result : null, registration);
  const history = matched && result?.motHistory?.status === "available" && sameReg(result.motHistory.registration, registration) ? result.motHistory : null;
  const cover = coverLine(view);
  return <div className="space-y-2 mt-2 text-xs" aria-label="Vehicle check summary">
    <div className="flex flex-wrap items-center gap-2">
      <StatusPill tone={statusTone(view)}>{compactStatus(view)}{view.source ? " (" + view.source + ")" : ""}{cover && cover !== "Expiry not available" ? " · " + cover : ""}</StatusPill>
      <StatusPill tone={taxTone(valid?.taxStatus)}>Tax: {valid?.taxStatus || "Unverified"}</StatusPill>
    </div>
    {notices.filter(n => n.severity !== "info").map(n => <p key={n.message} className={n.severity === "stop" ? "rounded-md bg-destructive/10 border border-destructive/30 p-2 font-semibold text-destructive" : "text-warning font-medium"}>{noticePrefix(n.severity, n.message)}{n.message}</p>)}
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

export function VehicleComplianceCard({ registration, earliestDelivery, collectionMiles, autoCheck = false, compact = false, allowDetails = false, detailsOpen, onDetailsChange, jobId, onResult }: Readonly<{ registration: string; earliestDelivery?: string | null; collectionMiles?: string; autoCheck?: boolean; compact?: boolean; allowDetails?: boolean; detailsOpen?: boolean; onDetailsChange?: (open: boolean) => void; /** Binds the check to a job so the server records evidence and returns the job decision. */ jobId?: string; onResult?: (result: VehicleLookupResult) => void }>) {
  const online = useOnlineStatus();
  const [localOpen, setLocalOpen] = useState(false);
  const expanded = detailsOpen ?? localOpen;
  const setExpanded = (open: boolean) => {
    setLocalOpen(open);
    onDetailsChange?.(open);
  };
  const [result, setResult] = useState<VehicleLookupResult | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const inFlight = useRef(false);
  const autoChecked = useRef<string | null>(null);
  const currentReg = useRef(registration);
  currentReg.current = registration;
  // A lookup that finishes after unmount must not set state (or touch a torn-down page).
  const mounted = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  async function refresh(reuseRecent = false) {
    if (inFlight.current) return;
    const reg = normalizeRegistration(registration);
    inFlight.current = true;
    setBusy(true); setError(""); setResult(null);
    try {
      const next = await lookupVehicle(registration, jobId ? { reuseRecent, jobId } : { reuseRecent });
      if (!mounted.current || normalizeRegistration(currentReg.current) !== reg) return;
      const matches = !!next.registration && normalizeRegistration(next.registration) === reg;
      if (matches) { setResult(next); onResult?.(next); }
      const dvsaMatched = matches && next.motHistory?.status === "available" && normalizeRegistration(next.motHistory.registration ?? "") === reg;
      if (!matches || (!next.success && !dvsaMatched)) setError(next.error || "Vehicle lookup could not verify this registration.");
    } catch { if (mounted.current) setError("Vehicle lookup unavailable. Try again or verify manually."); }
    finally { inFlight.current = false; if (mounted.current) setBusy(false); }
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
  if (compact && (!allowDetails || !expanded)) {
    const matched = sameReg(result?.registration, registration);
    const view = lookupMotView(result, registration, earliestDelivery);
    const notices = complianceNotices(result, registration, earliestDelivery, undefined, viewNotices(view));
    const stop = notices.filter(n => n.severity === "stop");
    const conflicts = resolveVehicleIdentity(matched ? result : null, registration).conflicts;
    const history = matched && result?.motHistory?.status === "available" && sameReg(result.motHistory.registration, registration) ? result.motHistory : null;
    const historyIssues = history ? historyWarnings(history) : [];
    const blocked = view.movementDecision === "blocked";
    const review = view.movementDecision === "review_required" || conflicts.length > 0 || historyIssues.length > 0 || history?.outstandingRecall === "yes" || !online;
    const tone: Tone = blocked ? "bad" : review ? "warn" : statusTone(view);
    const checking = busy || waiting;
    const Icon = TONE_ICON[checking ? "neutral" : tone];
    const mot = { valid: "MOT Valid", exempt: "MOT Exempt", expired: "MOT Expired",
      not_valid: "MOT Invalid", required_not_found: "MOT Not Found", unverified: "MOT Unverified" };
    const tax = matched && result?.success ? result.taxStatus?.trim() : "";
    const rowClass = "w-full min-h-11 flex items-center gap-2 rounded-xl border border-border bg-card px-3 py-2 text-left text-sm";
    const row = <>
      <span className={`flex min-w-0 items-center gap-1.5 ${checking ? "text-muted-foreground" : { good: "text-success", bad: "text-destructive", warn: "text-warning", neutral: "text-muted-foreground" }[tone]}`}>
        <Icon className="size-4 shrink-0" aria-hidden="true" />
        {checking ? "Checking MOT…" : mot[view.motStatus]}
      </span>
      <span className={`min-w-0 flex-1 break-words border-l border-border pl-2 ${taxTone(tax) === "warn" ? "text-warning" : ""}`}>Road Tax · {checking ? "Checking…" : tax || "Unverified"}</span>
    </>;
    return <section aria-label="Vehicle compliance" className="space-y-2">
      {allowDetails ? (
        <button type="button" className={rowClass} aria-expanded={false} onClick={() => setExpanded(true)}>
          {row}<ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
        </button>
      ) : <output className={rowClass}>{row}</output>}
      {!allowDetails && jobId && <DriverMotBanner jobId={jobId} refreshKey={result ? 1 : 0}
        lookupStop={!checking && matched && view.mode !== "shadow" && (blocked || view.movementDecision === "review_required" || stop.length > 0)} />}
      {!checking && allowDetails && <>
        {stop.map(n => <p key={n.message} role="alert" className="rounded-lg bg-destructive/10 p-2 text-xs font-medium text-destructive">{n.message}</p>)}
        {blocked && !stop.length && <p role="alert" className="text-sm text-destructive">Do not dispatch</p>}
        {review && <p role="alert" className="text-sm text-warning">Review required</p>}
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
    {error && <InlineError variant="field">{error}</InlineError>}
    {busy || waiting ? <output className="block text-xs text-muted-foreground">Checking MOT and Road Tax…</output> : <VehicleComplianceSummary registration={registration} result={result} earliestDelivery={earliestDelivery} collectionMiles={collectionMiles} />}
  </section>;
}
