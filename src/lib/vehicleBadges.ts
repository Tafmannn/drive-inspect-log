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

// The pilot WebPs have opaque 256px canvases. Mask their outer edges and
// compensate for the different amounts of whitespace around each emblem.
const roundMask = "ellipse(39.5% 40.5% at 50% 51%)";
const badges = {
  bmw: { src: bmw, width: 100, clipPath: roundMask, transform: "translateY(-1%)" },
  landrover: {
    src: landRover, width: 103, clipPath: "ellipse(46.5% 28% at 48.5% 52%)",
    transform: "translate(1.5%, -2%)",
  },
  mercedesbenz: { src: mercedes, width: 103, clipPath: roundMask, transform: "translateY(-1%)" },
  porsche: {
    src: porsche, width: 102, transform: "translateY(1%)",
    clipPath: "polygon(18.5% 14.5%, 25% 12%, 32% 10%, 41% 8.5%, 50% 8%, 59% 8.5%, 68% 10%, 75% 12%, 81% 14.5%, 81% 46%, 80% 55%, 78.5% 61%, 76% 67%, 73% 72%, 69% 78%, 64% 84%, 59% 88%, 54% 91.5%, 50% 93.5%, 46% 91.5%, 41% 88%, 36% 84%, 30% 78%, 26% 72%, 23% 67%, 20.5% 61%, 19% 55%, 18.5% 46%)",
  },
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
