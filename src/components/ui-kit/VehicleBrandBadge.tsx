import { useState } from "react";
import { CarFront } from "lucide-react";
import { resolveVehicleBadge } from "@/lib/vehicleBadges";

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
          className={`aspect-square max-w-none shrink-0 object-contain ${"darkClass" in badge ? badge.darkClass : ""}`}
          style={{ width: badge.width + "%", clipPath: badge.clipPath, transform: badge.transform }}
          onError={() => setFailed(badge.src)}
        />
      ) : <CarFront className="size-5" />}
    </span>
  );
}
