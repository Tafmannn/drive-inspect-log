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
    <div className="min-w-0 [overflow-wrap:anywhere]">
      <p className="flex items-center text-[15px] font-semibold leading-5">
        {withBadge && (
          <span className="mr-2.5 shrink-0 inline-flex w-9 justify-center py-px">
            <VehicleBrandBadge compact inline make={make} />
          </span>
        )}
        <span className="min-w-0">{name || "Vehicle details unavailable"}</span>
      </p>
      {(details || client?.trim()) && (
        <div className={`text-[13px] font-medium leading-[19px] ${withBadge ? "pl-[46px]" : ""}`}>
          {details && <p className="text-muted-foreground">{details}</p>}
          {client?.trim() && <p>{client.trim()}</p>}
        </div>
      )}
    </div>
  );
}
