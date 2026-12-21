import { vehicleDisplayName } from "@/lib/vehicleDisplay";
import { VehicleBrandBadge } from "./VehicleBrandBadge";

interface VehicleIdentityProps {
  make?: string | null;
  model?: string | null;
  colour?: string | null;
  year?: string | number | null;
  client?: string | null;
  showBadge: boolean;
}

export function VehicleIdentity({ make, model, colour, year, client, showBadge }: VehicleIdentityProps) {
  const name = vehicleDisplayName(make, model);
  const details = [colour?.trim(), year?.toString().trim()].filter(Boolean).join(" · ");
  return (
    <div className="min-w-0 space-y-0.5 [overflow-wrap:anywhere]">
      <p className="flex items-center text-sm font-semibold leading-snug">
        {showBadge && make?.trim() && (
          <span className="mr-2.5 shrink-0 inline-flex align-middle py-[3px] [&>span]:size-8">
            <VehicleBrandBadge compact make={make} />
          </span>
        )}
        <span className="min-w-0">{name || "Vehicle details unavailable"}</span>
      </p>
      {details && <p className="text-xs text-muted-foreground">{details}</p>}
      {client?.trim() && <p className="text-xs text-muted-foreground">{client.trim()}</p>}
    </div>
  );
}
