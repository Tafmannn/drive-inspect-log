import { useState, useRef } from "react";
import { ShieldCheck, RefreshCw, CheckCircle2, XCircle, AlertTriangle, HelpCircle, Clock, Info } from "lucide-react";
import { Button } from "@/components/ui/button";
import { lookupVehicle, type VehicleLookupResult } from "@/lib/vehicleLookupApi";
import { complianceNotices, normalizeRegistration, todayInUk, type ComplianceSeverity } from "@/lib/vehicleCompliance";

function noticePrefix(severity: ComplianceSeverity) {
  if (severity === "stop") return "Do not drive — ";
  if (severity === "review") return "Review — ";
  return "";
}

type StatusTone = "success" | "danger" | "warning" | "neutral";

const statusStyles = {
  success: { surface: "border-border bg-success-soft", text: "text-success", Icon: CheckCircle2 },
  danger: { surface: "border-border bg-danger-soft", text: "text-destructive", Icon: XCircle },
  warning: { surface: "border-border bg-warning-soft", text: "text-warning", Icon: AlertTriangle },
  neutral: { surface: "border-border bg-muted", text: "text-muted-foreground", Icon: HelpCircle },
} as const;

const noticeStyles = {
  stop: { surface: "border-destructive bg-danger-soft", text: "text-destructive", Icon: AlertTriangle },
  review: { surface: "border-warning bg-warning-soft", text: "text-warning", Icon: AlertTriangle },
  info: { surface: "border-border bg-info-soft", text: "text-info", Icon: Info },
} as const;

// DVLA dates are calendar dates, not local timestamps. Preserve unexpected
// source strings rather than silently turning them into a different date.
const dateFormatter = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });
function calendarDate(value?: string | null) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
  const date = new Date(value + "T00:00:00Z");
  return Number.isFinite(date.getTime()) && date.toISOString().slice(0, 10) === value ? date : null;
}
function displayDate(value: string) {
  const date = calendarDate(value);
  return date ? dateFormatter.format(date) : value;
}

// Presentation only: never imply a fresh pass when the existing notice
// rules require a recheck. Reported DVLA text and notices remain unchanged.
function statusTone(kind: "mot" | "tax", status: string | null | undefined, date: string | null | undefined, fresh: boolean, today: string, earliestDelivery?: string | null): StatusTone {
  const normalized = status?.trim().toLowerCase();
  const parsed = calendarDate(date);
  const dateKey = parsed?.toISOString().slice(0, 10);
  if (kind === "mot") {
    if (normalized === "not valid" || (dateKey && dateKey < today)) return "danger";
    if (normalized !== "valid") return "neutral";
    if (!parsed || !dateKey || !fresh) return "warning";
    if (earliestDelivery && calendarDate(earliestDelivery) && dateKey < earliestDelivery) return "danger";
    if ((parsed.getTime() - Date.parse(today)) / 86400000 <= 7) return "warning";
    return "success";
  }
  if (normalized === "untaxed" || normalized === "not taxed for on road use") return "danger";
  if (normalized === "sorn") return "warning";
  if (normalized !== "taxed") return "neutral";
  return !fresh || (dateKey && dateKey <= today) ? "warning" : "success";
}

function StatusTile({ label, status, tone, date, dateLabel, unavailable }: Readonly<{
  label: string; status?: string | null; tone: StatusTone; date?: string | null; dateLabel: string; unavailable: string;
}>) {
  const { surface, text, Icon } = statusStyles[tone];
  return (
    <div className={`min-w-0 rounded-lg border p-3 ${surface}`}>
      <div className={`flex items-center gap-1.5 ${text}`}>
        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        <p className="text-xs font-medium text-foreground">{label}</p>
      </div>
      <p className={`mt-1.5 break-words text-base font-semibold leading-tight ${text}`}>{status || "Unverified"}</p>
      <div className="mt-2 space-y-0.5">
        {date ? <>
          <p className="text-xs text-muted-foreground">{dateLabel}</p>
          <p className="break-words text-xs font-medium tabular-nums text-foreground">{displayDate(date)}</p>
        </> : <p className="text-xs text-muted-foreground">{unavailable}</p>}
      </div>
    </div>
  );
}

export function VehicleComplianceSummary({ registration, result, earliestDelivery, showHeading = true }: Readonly<{ registration: string; result: VehicleLookupResult | null; earliestDelivery?: string | null; showHeading?: boolean }>) {
  const valid = result?.success && result.registration && normalizeRegistration(result.registration) === normalizeRegistration(registration) ? result : null;
  const now = new Date();
  const today = todayInUk(now);
  const notices = complianceNotices(valid, registration, earliestDelivery, now);
  const checkedAt = valid?.checkedAt ? Date.parse(valid.checkedAt) : NaN;
  const fresh = Number.isFinite(checkedAt) && checkedAt <= now.getTime() + 60000 && now.getTime() - checkedAt <= 86400000;
  return (
    <div className={`space-y-3 ${showHeading ? "rounded-xl border border-border bg-card p-3 sm:p-4" : ""}`}>
      {showHeading && <div className="flex items-center gap-2.5">
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground">
          <ShieldCheck className="h-5 w-5" aria-hidden="true" />
        </span>
        <div className="min-w-0">
          <h3 className="text-sm font-semibold text-foreground">Vehicle compliance</h3>
          <p className="text-xs text-muted-foreground">DVLA vehicle check</p>
        </div>
      </div>}
      <div className="grid grid-cols-1 min-[340px]:grid-cols-2 gap-2">
        <StatusTile label="MOT" status={valid?.motStatus} tone={statusTone("mot", valid?.motStatus, valid?.motExpiryDate, fresh, today, earliestDelivery)} date={valid?.motExpiryDate} dateLabel="Expiry date" unavailable="Expiry not available" />
        <StatusTile label="Road tax" status={valid?.taxStatus} tone={statusTone("tax", valid?.taxStatus, valid?.taxDueDate, fresh, today)} date={valid?.taxDueDate} dateLabel="Tax due date" unavailable="Due date not available" />
      </div>
      <div aria-live="polite" className="space-y-2">
        {notices.map(n => {
          const { surface, text, Icon } = noticeStyles[n.severity];
          return <div key={n.message} className={`flex items-start gap-2 rounded-md border p-2.5 ${surface}`}>
            <Icon className={`mt-0.5 h-4 w-4 shrink-0 ${text}`} aria-hidden="true" />
            <p className={`min-w-0 break-words text-xs leading-relaxed ${n.severity === "stop" ? "font-semibold text-destructive" : "text-foreground"}`}>{noticePrefix(n.severity)}{n.message}</p>
          </div>;
        })}
      </div>
      <div className="space-y-2 border-t border-border pt-2.5 text-xs text-muted-foreground">
        <p className="flex items-start gap-2"><Clock className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span>DVLA · {valid?.checkedAt && Number.isFinite(Date.parse(valid.checkedAt)) ? "Checked " + new Date(valid.checkedAt).toLocaleString("en-GB", { timeZone: "Europe/London", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" }) + " UK" : "No verified timestamp"}{valid && !fresh && <span className="block font-semibold text-warning">Recheck required — data may be out of date</span>}</span></p>
        <p className="flex items-start gap-2 leading-relaxed"><Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /><span>Always verify insurance, roadworthiness and authorised trade plate use independently.</span></p>
      </div>
    </div>
  );
}

export function VehicleComplianceCard({ registration, earliestDelivery }: Readonly<{ registration: string; earliestDelivery?: string | null }>) {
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
      if (next.success && next.registration && normalizeRegistration(next.registration) === normalizeRegistration(registration)) setResult(next);
      else setError(next.error || "DVLA could not verify this registration.");
    } catch { setError("DVLA lookup unavailable. Try again or verify manually."); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <section className="rounded-xl border border-border bg-card p-4 space-y-3" aria-label="Vehicle compliance">
    <div className="flex items-center justify-between gap-2">
      <div className="flex min-w-0 items-center gap-2.5"><span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground"><ShieldCheck className="h-5 w-5" aria-hidden="true" /></span><div className="min-w-0"><h2 className="text-sm font-semibold">Vehicle compliance</h2><p className="text-xs text-muted-foreground">DVLA vehicle check</p></div></div>
      <Button type="button" size="sm" variant="outline" className="shrink-0" disabled={busy || !registration.trim()} onClick={refresh}><RefreshCw className={`h-4 w-4 mr-1 ${busy ? "animate-spin" : ""}`} />{busy ? "Checking…" : "Check DVLA"}</Button>
    </div>
    {error && <p role="alert" className="text-xs text-destructive">{error}</p>}
    <VehicleComplianceSummary registration={registration} result={result} earliestDelivery={earliestDelivery} showHeading={false} />
  </section>;
}
