import { useState } from "react";
import { CarFront } from "lucide-react";
import { resolveVehicleBadge } from "@/lib/vehicleBadges";

// Axentra standard: enlarge the artwork inside the existing layout slot.
// Keep each manufacturer's optical sizing and mask intact.
const BADGE_SCALE = 1.1;

interface Props {
  make?: string | null;
  compact?: boolean;
}

// The adjacent vehicle label remains the accessible source of truth.
export function VehicleBrandBadge({ make, compact }: Props) {
  const badge = resolveVehicleBadge(make);
  const [failed, setFailed] = useState<string | null>(null);
  return (
    <span
      aria-hidden="true"
      data-testid="vehicle-brand-badge"
      className={`inline-flex shrink-0 items-center justify-center text-slate-500 ${
        compact ? "size-11" : "size-[54px]"
      }`}
    >
      {badge && badge.src !== failed ? (
        <img
          key={badge.src}
          src={badge.src}
          alt=""
          draggable={false}
          decoding="async"
          className="aspect-square max-w-none shrink-0 object-contain drop-shadow-[0_0_0.5px_rgba(15,23,42,0.55)] dark:drop-shadow-[0_0_0.7px_rgba(255,255,255,0.8)]"
          style={{
            width: Math.round(badge.width * BADGE_SCALE * 10) / 10 + "%",
            clipPath: badge.clipPath,
            transform: badge.transform,
          }}
          onError={() => setFailed(badge.src)}
        />
      ) : <CarFront className="size-5" />}
    </span>
  );
}
