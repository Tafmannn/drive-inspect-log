import { vehicleDisplayName } from "@/lib/vehicleDisplay";
import { useJobActionChoices } from "@/components/JobActionChoices";
/**
 * DriverJobCard — one job in the driver's list, compact enough that several
 * fit on a phone screen.
 *
 * Layout:
 * 1. Status · job reference · plate (+ risk chip)
 * 2. Client · job ref
 * 3. Route: collection → delivery (town, postcode, company)
 * 4. When: day, collection window, distance (only when reliable)
 * 5. Workflow blocker / warning / delivery restriction strip
 * 6. Action row: Call + Navigate for the current leg, and the primary CTA
 *
 * Full addresses and both contacts live on the job page (tap the card).
 */

import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { VehicleBrandBadge } from "@/components/ui-kit/VehicleBrandBadge";
import { badgePilotEnabled } from "@/lib/vehicleBadges";
import { UKPlate } from "@/components/UKPlate";
import { AlertTriangle, CalendarDays, ChevronRight, Navigation, Phone } from "lucide-react";
import { getStatusStyle } from "@/lib/statusConfig";
import type { DriverJobSummary } from "@/lib/driverJobSummary";
import { getWorkflowBrain } from "@/lib/workflowBrain";
import { cn } from "@/lib/utils";

interface DriverJobCardProps {
  summary: DriverJobSummary;
  onPrimaryAction: () => void;
  onCardClick: () => void;
}

export function mapsUrl(address: string): string {
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(address)}`;
}

const hhmm = (t: string | null | undefined) => (t ? t.slice(0, 5) : null);

/** "Today", "Tomorrow", "Yesterday", or "Wed 25 Nov". */
function dayLabel(day: string | null | undefined, today = new Date()): string | null {
  if (!day) return null;
  const d = new Date(`${day.slice(0, 10)}T12:00:00`);
  if (Number.isNaN(d.getTime())) return null;
  const t = new Date(today.getFullYear(), today.getMonth(), today.getDate(), 12);
  const diff = Math.round((d.getTime() - t.getTime()) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Tomorrow";
  if (diff === -1) return "Yesterday";
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short" }).replace(",", "");
}

function RouteLine({ kind, place, company }: { kind: "Collect" | "Deliver"; place: string; company: string | null }) {
  return (
    <div className="flex min-w-0 items-center gap-2.5">
      <span
        aria-hidden
        className={cn(
          "h-2.5 w-2.5 shrink-0 rounded-full border-2",
          kind === "Collect" ? "border-primary bg-card" : "border-success bg-success",
        )}
      />
      <p className="min-w-0 [overflow-wrap:anywhere] text-sm text-foreground">
        <span className="sr-only">{kind === "Collect" ? "Collect from" : "Deliver to"}: </span>
        <span className="font-medium">{place}</span>
        {company && <span className="text-muted-foreground"> · {company}</span>}
      </p>
    </div>
  );
}

export function DriverJobCard({ summary, onPrimaryAction, onCardClick }: DriverJobCardProps) {
  const job = summary._raw;
  const status = getStatusStyle(job.status);

  // ── Workflow brain (additive — never replaces existing CTA logic) ──
  const brain = getWorkflowBrain({ job });
  const brainBlocker = brain.blockers[0] ?? null;
  const brainWarning = brain.warnings[0] ?? null;
  const showRiskChip = brain.riskLevel === "high" || brain.riskLevel === "medium" || !!brainBlocker;
  const deliveryRestriction = summary.constraints.find((c) => c.kind === "do_not_deliver_before");
  const strip = brainBlocker
    ? { text: brainBlocker, tone: "destructive" as const }
    : brainWarning
      ? { text: brainWarning, tone: "warning" as const }
      : null;

  const showBadge = badgePilotEnabled();
  const vehicle = vehicleDisplayName(job.vehicle_make, job.vehicle_model);
  const pickupPlace = [job.pickup_city, summary.pickup_postcode].filter(Boolean).join(", ") || summary.pickup_address_full;
  const deliveryPlace = [job.delivery_city, summary.delivery_postcode].filter(Boolean).join(", ") || summary.delivery_address_full;
  const window = [hhmm(job.pickup_time_from), hhmm(job.pickup_time_to)].filter(Boolean).join("–");
  const when = [
    dayLabel(job.job_date),
    window || null,
    summary.route_metrics_reliable && summary.route_distance_miles != null ? `${Math.round(summary.route_distance_miles)} mi` : null,
  ].filter(Boolean);

  const choices = useJobActionChoices();

  return (
    <Card
      className="job-surface cursor-pointer overflow-hidden rounded-[14px] border border-border p-0 transition-colors active:bg-muted/50"
      onClick={onCardClick}
    >
      <div className="space-y-2.5 p-3.5">
        <div className="flex min-w-0 items-center justify-between gap-2">
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1">
            <span
              style={status.label === "READY" ? undefined : { backgroundColor: status.backgroundColor, color: status.color }}
              className={`inline-flex items-center rounded-full px-2.5 py-1 text-xs font-semibold ${status.label === "READY" ? "job-ready" : ""}`}
            >
              {status.label === "READY" ? "Ready" : status.label}
            </span>
            <span className="text-xs font-medium tabular-nums text-muted-foreground [overflow-wrap:anywhere]">{summary.job_ref}</span>
            {showRiskChip && (
              <span
                className={cn(
                  "inline-flex items-center rounded-full px-2 py-0.5 text-xs font-semibold",
                  brain.riskLevel === "high" ? "bg-destructive/10 text-destructive" : "bg-warning/15 text-warning",
                )}
                aria-label={`Risk ${brain.riskLevel}`}
              >
                {brain.riskLevel === "high" ? "Action needed" : "Heads up"}
              </span>
            )}
          </div>
          <UKPlate size="compact" reg={summary.vehicle_reg} />
        </div>

        <div className="flex min-w-0 items-center gap-2.5">
          {/* Centred on the whole text block, not just the vehicle name. */}
          {showBadge && vehicle && <VehicleBrandBadge compact inline make={job.vehicle_make} />}
          <div className="min-w-0 flex-1">
            {vehicle && (
              <p className="text-[15px] font-semibold leading-5 text-foreground [overflow-wrap:anywhere]">
                {vehicle}
              </p>
            )}
            <div className="flex flex-wrap items-center justify-between gap-x-2.5 gap-y-1 text-[13px] font-medium text-muted-foreground">
              <span className="min-w-0 text-foreground [overflow-wrap:anywhere]">{summary.client_name}</span>
              {when.length > 0 && (
                <p className="flex min-w-0 items-center gap-1">
                  <CalendarDays className="size-3.5 shrink-0" aria-hidden />
                  {when.join(" · ")}
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Route */}
        <div className="relative space-y-1.5 rounded-[10px] bg-muted/[0.65] px-3 py-2.5 before:absolute before:left-4 before:top-[26px] before:bottom-[26px] before:w-0.5 before:bg-muted-foreground/40">
          <RouteLine kind="Collect" place={pickupPlace} company={summary.pickup_company} />
          <RouteLine kind="Deliver" place={deliveryPlace} company={summary.delivery_company} />
        </div>

        {strip && (
          <p
            className={cn(
              "flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium",
              strip.tone === "destructive" ? "bg-destructive/10 text-destructive" : "bg-warning/10 text-warning",
            )}
          >
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="[overflow-wrap:anywhere]">{strip.text}</span>
          </p>
        )}
        {deliveryRestriction && (
          <p className="flex items-center gap-1.5 rounded-lg bg-destructive/10 px-2.5 py-1.5 text-xs font-medium text-destructive">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden />
            <span className="[overflow-wrap:anywhere]">{deliveryRestriction.label}</span>
          </p>
        )}

        {/* Actions: the current leg's contact and destination, then the next step */}
        <div className="flex items-center gap-2 pt-0.5">
          {summary.current_contact_phone ? (
            <Button type="button" variant="outline" size="icon" className="job-action job-secondary h-11 w-11 shrink-0"
              onClick={e => { e.stopPropagation(); choices.contact(summary.current_contact_phone, job.has_pickup_inspection ? "Delivery contact" : "Collection contact"); }}
              aria-label="Contact">
              <Phone className="h-[18px] w-[18px]" aria-hidden />
            </Button>
          ) : (
            <Button variant="outline" size="icon" className="job-action job-secondary h-11 w-11 shrink-0" disabled aria-label="No phone number">
              <Phone className="h-[18px] w-[18px]" aria-hidden />
            </Button>
          )}
          <Button type="button" variant="outline" size="icon" className="job-action job-secondary h-11 w-11 shrink-0"
            disabled={!summary.nav_address} onClick={e => { e.stopPropagation(); choices.navigate(summary.nav_address); }} aria-label="Navigate">
            <Navigation className="h-[18px] w-[18px]" aria-hidden />
          </Button>
          <Button
            onClick={(e) => { e.stopPropagation(); onPrimaryAction(); }}
            className="job-action h-auto min-w-0 flex-1 whitespace-normal py-1 text-sm font-semibold"
          >
            <span className="[overflow-wrap:anywhere]">{summary.primary_cta.label}</span>
            <ChevronRight className="ml-1 h-4 w-4 shrink-0" aria-hidden />
          </Button>
        </div>
      </div>
      {choices.dialog}
    </Card>
  );
}
