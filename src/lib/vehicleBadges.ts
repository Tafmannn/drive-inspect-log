// Staging concepts only. A build-time gate keeps the pilot independent of
// network access and out of production, even if the opt-in is set there.
import bmw from "@/assets/badge-pilot/bmw.webp?inline";
import landRover from "@/assets/badge-pilot/land-rover.webp?inline";
import mercedes from "@/assets/badge-pilot/mercedes-benz.webp?inline";
import porsche from "@/assets/badge-pilot/porsche.webp?inline";

export function badgePilotEnabled() {
  return import.meta.env.VITE_APP_ENV === "staging" &&
    import.meta.env.VITE_VEHICLE_BADGES_ENABLED === "true";
}

const badges = {
  bmw: { src: bmw, width: 89 },
  landrover: { src: landRover, width: 92 },
  mercedesbenz: { src: mercedes, width: 92 },
  porsche: { src: porsche, width: 90 },
} as const;

export function resolveVehicleBadge(make?: string | null) {
  const key = (make ?? "").normalize("NFKD").replace(/\p{M}/gu, "")
    .toLowerCase().trim().replace(/[\s.\u2010-\u2015-]+/g, "");
  switch (key) {
    case "mercedes": return badges.mercedesbenz;
    case "bmw":
    case "landrover":
    case "mercedesbenz":
    case "porsche": return badges[key];
    default: return null;
  }
}
