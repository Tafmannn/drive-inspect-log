/**
 * JobHeaderCard — shared identity block for a job across surfaces.
 *
 * Used by JobDetail, PodReport, and any future surface that opens with the
 * canonical "status pill · job ref · UK plate · vehicle line" header.
 *
 * Pure presentational. All data is passed in. Status colours come from the
 * existing `getStatusStyle` map at the call site so this primitive does not
 * re-import status logic.
 */
import type { ReactNode } from "react";
import type { StatusTone } from "@/lib/statusTones";
import { Building, ChevronDown } from "lucide-react";
import { Card } from "@/components/ui/card";
import { VehicleIdentity } from "@/components/ui-kit/VehicleIdentity";
import { badgePilotEnabled } from "@/lib/vehicleBadges";
import { UKPlate } from "@/components/UKPlate";
import { VehicleCatalogueImage } from "./VehicleCatalogueImage";

interface JobHeaderCardProps {
  /** External job number or short id, e.g. "AX1234". */
  jobRef: string;
  /** UK registration plate, rendered with <UKPlate>. */
  vehicleReg: string;
  /** Pre-styled status badge — { backgroundColor, color, label, tone? }. With a
   *  tone (getStatusStyle) the badge follows the active theme; otherwise the hex pair is used. */
  status: {
    backgroundColor: string;
    color: string;
    label: string;
    tone?: StatusTone;
  };
  /** Vehicle make. */
  make?: string | null;
  /** Vehicle model. */
  model?: string | null;
  /** Vehicle colour. */
  colour?: string | null;
  /** Vehicle year. */
  year?: string | number | null;
  /** Optional client line (company/name). */
  client?: string | null;
  /** Optional client email appended after a separator. */
  clientEmail?: string | null;
  /** Catalogue artwork file (jobs.catalogue_image_path). Panel is hidden when absent. */
  vehicleImagePath?: string | null;
  /** UKPlate variant — "front" (default) or "rear". */
  plateVariant?: "front" | "rear";
  /** Right-aligned slot inside the header row (e.g. EvidenceStatusBadges). */
  rightSlot?: ReactNode;
  /** Children rendered beneath the identity block (e.g. progress bar). */
  children?: ReactNode;
  className?: string;
  /** Compact job workspace layout; other surfaces retain the existing template. */
  compact?: boolean;
}

export function JobHeaderCard({
  jobRef,
  vehicleReg,
  status,
  make,
  model,
  colour,
  year,
  client,
  clientEmail,
  plateVariant,
  vehicleImagePath,
  rightSlot,
  children,
  className,
  compact = false,
}: JobHeaderCardProps) {
  const showBadge = compact && badgePilotEnabled();
  if (compact) return (
    <Card className={`job-surface p-3.5 ${clientEmail && !children ? "pb-0.5" : ""} rounded-[14px] bg-card border border-border space-y-2 min-w-0 ${className ?? ""}`}>
      <div className="flex items-center justify-between gap-1 flex-wrap">
        <span data-status-tone={status.tone} style={status.tone ? undefined : { backgroundColor: status.backgroundColor, color: status.color }}
          className="inline-flex rounded-full px-2.5 py-1 text-xs font-semibold">
          {status.label === "READY" ? "Ready for pickup" : status.label}
        </span>
        <UKPlate size="standard" reg={vehicleReg} variant={plateVariant} />
      </div>
      <div className="flex gap-3 items-center min-w-0">
        {!showBadge && (
          <VehicleCatalogueImage key={vehicleImagePath ?? "none"} path={vehicleImagePath} label={[make, model].filter(Boolean).join(" ")} className="w-24 shrink-0" />
        )}
        <div className="min-w-0 flex-1 space-y-0.5">
          <VehicleIdentity {...{ make, model, colour, year, client, showBadge }} />
          {rightSlot}
        </div>
      </div>
      {showBadge && vehicleImagePath && (
        <VehicleCatalogueImage key={vehicleImagePath} path={vehicleImagePath} label={[make, model].filter(Boolean).join(" ")} collapsible />
      )}
      {clientEmail && (
        <details className="group border-t border-border text-[13px] font-medium">
          <summary className="flex min-h-11 cursor-pointer items-center justify-between text-primary font-semibold">
            Customer contact
            <ChevronDown aria-hidden className="size-4 transition-transform group-open:rotate-180" />
          </summary>
          <p className="break-all pb-3 text-muted-foreground">{clientEmail}</p>
        </details>
      )}
      {children}
    </Card>
  );
  return (
    <Card className={`p-4 rounded-xl bg-card border border-border shadow-sm space-y-2 ${className ?? ""}`}>
      <VehicleCatalogueImage
        key={vehicleImagePath ?? "none"}
        path={vehicleImagePath}
        label={[make, model].filter(Boolean).join(" ")}
        className="-mx-1 -mt-1 mb-2"
      />
      <div className="flex flex-wrap items-center justify-between gap-2 mb-1">
        <span
          data-status-tone={status.tone} style={status.tone ? undefined : { backgroundColor: status.backgroundColor, color: status.color }}
          className="inline-flex items-center rounded-full px-3 py-1 text-[13px] font-semibold uppercase leading-none"
        >
          {status.label}
        </span>
        <UKPlate size="standard" reg={vehicleReg} variant={plateVariant} />
      </div>

      <div className="flex items-center justify-between gap-2">
        <p className="text-sm font-semibold text-foreground tabular-nums">Job {jobRef}</p>
        {rightSlot}
      </div>

      {(make || model || colour || year) && (
        <p className="text-sm text-foreground">
          {make} {model}
          {colour && (
            <>
              <span className="text-muted-foreground"> — </span>
              <span className="text-foreground">{colour}</span>
            </>
          )}
          {year && <span className="text-muted-foreground"> ({year})</span>}
        </p>
      )}

      {client && (
        <div className="flex items-center gap-1.5">
          <Building className="h-3 w-3 text-muted-foreground" />
          <span className="text-xs text-muted-foreground">
            {client}
            {clientEmail && ` · ${clientEmail}`}
          </span>
        </div>
      )}

      {children}
    </Card>
  );
}
