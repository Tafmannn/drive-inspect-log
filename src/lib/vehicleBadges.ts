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
function vector(src: string, width = 98, darkClass = "dark:invert dark:hue-rotate-180") {
  return { src, width, darkClass, clipPath: "none", transform: "none" };
}

const badges = {
  volkswagen: vector(volkswagen, 82),
  kia: vector(kia),
  audi: vector(audi),
  mg: vector(mg, 82, "dark:brightness-150"),
  ford: vector(ford, 98, ""),
  toyota: vector(toyota),
  skoda: vector(skoda, 83),
  vauxhall: vector(vauxhall, 82, "dark:brightness-150"),
  byd: vector(byd, 98, "dark:brightness-150"),
  hyundai: vector(hyundai),
  jaecoo: vector(jaecoo),
  nissan: vector(nissan, 94),
  peugeot: vector(peugeot, 88),
  volvo: vector(volvo, 84),
  renault: vector(renault, 87),
  mini: vector(mini, 98, ""),
  tesla: vector(tesla, 84, "dark:brightness-150"),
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
