/**
 * Standard photo order: Front, Rear, Driver Side, Passenger Side, Interior,
 * Dashboard, Fuel Gauge, then everything else, oldest first. Keeps a photo
 * that was uploaded late in its usual place.
 */
import { PHOTO_TYPES_BY_INSPECTION } from "@/features/inspection/inspectionFormConfig";

const RANK = new Map(
  [...PHOTO_TYPES_BY_INSPECTION.pickup, ...PHOTO_TYPES_BY_INSPECTION.delivery].map((p, i) => [p.key, i]),
);

export function inStandardOrder<T extends { type: string; created_at?: string | null }>(photos: readonly T[]): T[] {
  const rank = (p: T) => RANK.get(p.type) ?? RANK.size;
  return [...photos].sort(
    (a, b) => rank(a) - rank(b) || (a.created_at ?? "").localeCompare(b.created_at ?? ""),
  );
}
