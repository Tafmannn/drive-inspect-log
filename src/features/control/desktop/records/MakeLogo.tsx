/** The maker's logo beside a vehicle's name. The words next to it say the same, so screen readers skip it. */
import { VehicleBrandBadge } from "@/components/ui-kit/VehicleBrandBadge";
import { cn } from "@/lib/utils";

export function MakeLogo({ make, small }: { make?: string | null; small?: boolean }) {
  if (!make?.trim()) return null;
  return <span className={cn("inline-flex shrink-0", small && "[&>span]:h-6 [&>span]:w-6")}><VehicleBrandBadge inline contained make={make} /></span>;
}
