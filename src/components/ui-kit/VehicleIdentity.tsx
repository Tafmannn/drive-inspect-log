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

export function VehicleIdentity({ make, model, colour, year, client, showBadge }: Readonly<VehicleIdentityProps>) {
  const name = vehicleDisplayName(make, model);
  const details = [colour?.trim(), year?.toString().trim()].filter(Boolean).join(" · ");
  const withBadge = showBadge && !!make?.trim();
  return (
    <div className="flex min-w-0 items-center gap-2.5 [overflow-wrap:anywhere]">
      {/* Centred on the whole text block, not just the vehicle name. */}
      {withBadge && <VehicleBrandBadge compact inline make={make} />}
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-semibold leading-5">{name || "Vehicle details unavailable"}</p>
        {(details || client?.trim()) && (
          <div className="text-[13px] font-medium leading-[19px]">
            {details && <p className="text-muted-foreground">{details}</p>}
            {client?.trim() && <p>{client.trim()}</p>}
          </div>
        )}
      </div>
    </div>
  );
}
