// Staging concepts only. A build-time gate keeps the pilot independent of
// network access and out of production, even if the opt-in is set there.
import bmw from "@/assets/badge-pilot/bmw.webp?inline";
import landRover from "@/assets/badge-pilot/land-rover.webp?inline";
import mercedes from "@/assets/badge-pilot/mercedes-benz.webp?inline";
import porsche from "@/assets/badge-pilot/porsche.webp?inline";

import volkswagen from "@/assets/badge-pilot/volkswagen.svg?inline";
import kia from "@/assets/badge-pilot/kia.svg?inline";
import audi from "@/assets/badge-pilot/audi.svg?inline";
import mg from "@/assets/badge-pilot/mg.svg?inline";
import ford from "@/assets/badge-pilot/ford.svg?inline";
import toyota from "@/assets/badge-pilot/toyota.svg?inline";
import skoda from "@/assets/badge-pilot/skoda.svg?inline";
import vauxhall from "@/assets/badge-pilot/vauxhall.svg?inline";
import byd from "@/assets/badge-pilot/byd.svg?inline";
import hyundai from "@/assets/badge-pilot/hyundai.svg?inline";
import jaecoo from "@/assets/badge-pilot/jaecoo.svg?inline";
import nissan from "@/assets/badge-pilot/nissan.svg?inline";
import peugeot from "@/assets/badge-pilot/peugeot.svg?inline";
import volvo from "@/assets/badge-pilot/volvo.svg?inline";
import renault from "@/assets/badge-pilot/renault.svg?inline";
import mini from "@/assets/badge-pilot/mini.svg?inline";
import tesla from "@/assets/badge-pilot/tesla.svg?inline";

export function badgePilotEnabled() {
  return import.meta.env.VITE_APP_ENV === "staging" &&
    import.meta.env.VITE_VEHICLE_BADGES_ENABLED === "true";
}

// The pilot WebPs have opaque 256px canvases. Mask their outer edges and
// compensate for the different amounts of whitespace around each emblem.
const roundMask = "ellipse(39.5% 40.5% at 50% 51%)";

// The SVGs include their own edge highlights and shadows. Keep the same
// finishes in both themes and size the visible mark within the existing slot.
function vector(src: string, width: number) {
  return { src, width, clipPath: "none", transform: "none" };
}

const badges = {
  volkswagen: vector(volkswagen, 87),
  kia: vector(kia, 100),
  audi: vector(audi, 100),
  mg: vector(mg, 86),
  ford: vector(ford, 100),
  toyota: vector(toyota, 99),
  skoda: vector(skoda, 86),
  vauxhall: vector(vauxhall, 86),
  byd: vector(byd, 100),
  hyundai: vector(hyundai, 100),
  jaecoo: vector(jaecoo, 100),
  nissan: vector(nissan, 98),
  peugeot: vector(peugeot, 92),
  volvo: vector(volvo, 88),
  renault: vector(renault, 91),
  mini: vector(mini, 100),
  tesla: vector(tesla, 86),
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
  if (key === "mercedes") return badges.mercedesbenz;
  if (key === "vw") return badges.volkswagen;
  return Object.prototype.hasOwnProperty.call(badges, key)
    ? badges[key as keyof typeof badges]
    : null;
}
