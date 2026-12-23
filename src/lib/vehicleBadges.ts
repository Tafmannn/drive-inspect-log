import { heldBadgesEnabled, vehicleBadgesEnabled } from "./badgePolicy";
import { makeKey, manufacturers } from "./vehicleDisplay";
import { expansion } from "@/lib/badgeExtensionAssets";
import { expansion as held } from "@/lib/badgeHeldAssets";
import bmw from "@/assets/badge-pilot/bmw.webp?no-inline";
import landRover from "@/assets/badge-pilot/land-rover.webp?no-inline";
import mercedes from "@/assets/badge-pilot/mercedes-benz.webp?no-inline";
import porsche from "@/assets/badge-pilot/porsche.webp?no-inline";

import volkswagen from "@/assets/badge-pilot/volkswagen.svg?no-inline";
import kia from "@/assets/badge-pilot/kia.svg?no-inline";
import audi from "@/assets/badge-pilot/audi.svg?no-inline";
import mg from "@/assets/badge-pilot/mg.svg?no-inline";
import ford from "@/assets/badge-pilot/ford.svg?no-inline";
import toyota from "@/assets/badge-pilot/toyota.svg?no-inline";
import skoda from "@/assets/badge-pilot/skoda.svg?no-inline";
import vauxhall from "@/assets/badge-pilot/vauxhall.svg?no-inline";
import byd from "@/assets/badge-pilot/byd.svg?no-inline";
import hyundai from "@/assets/badge-pilot/hyundai.svg?no-inline";
import jaecoo from "@/assets/badge-pilot/jaecoo.svg?no-inline";
import nissan from "@/assets/badge-pilot/nissan.svg?no-inline";
import peugeot from "@/assets/badge-pilot/peugeot.svg?no-inline";
import volvo from "@/assets/badge-pilot/volvo.svg?no-inline";
import renault from "@/assets/badge-pilot/renault.svg?no-inline";
import mini from "@/assets/badge-pilot/mini.svg?no-inline";
import tesla from "@/assets/badge-pilot/tesla.svg?no-inline";

export function badgePilotEnabled() {
  return vehicleBadgesEnabled(
    import.meta.env.VITE_APP_ENV,
    import.meta.env.VITE_VEHICLE_BADGES_ENABLED,
    import.meta.env.PROD,
  );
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
  jaecoo: vector(jaecoo, 106),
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

const extraMakes = new Map<string, readonly [string, number]>([
  ["chery", ["chery", 98]],
  ["cupra", ["cupra", 90]],
  ["omoda", ["omoda", 108]],
  ["citroen", ["citroen", 87]],
  ["dacia", ["dacia", 96]],
  ["mazda", ["mazda", 93]],
  ["suzuki", ["suzuki", 85]],
  ["honda", ["honda", 92]],
  ["geely", ["geely", 96]],
  ["leapmotor", ["leapmotor", 82]],
  ["seat", ["seat", 85]],
  ["lexus", ["lexus", 94]],
  ["polestar", ["polestar", 85]],
  ["jeep", ["jeep", 98]],
  ["fiat", ["fiat", 84]],
  ["jaguar", ["jaguar", 99]],
  ["mitsubishi", ["mitsubishi", 89]],
  ["alfaromeo", ["alfa-romeo", 85]],
  ["subaru", ["subaru", 98]],
  ["smart", ["smart", 86]],
  ["changan", ["changan", 89]],
  ["alpine", ["alpine", 96]],
  ["xpeng", ["xpeng", 94]],
  ["lepas", ["lepas", 106]],
  ["aion", ["aion", 85]],
  ["kgm", ["kgm", 96]],
  ["genesis", ["genesis", 108]],
  ["abarth", ["abarth", 86]],
  ["dsautomobiles", ["ds", 86]],
  ["ineos", ["ineos", 100]],
  ["maxus", ["maxus", 94]],
  ["isuzu", ["isuzu", 100]],
  ["iveco", ["iveco", 100]],
  ["man", ["man", 97]],
  ["gwm", ["gwm", 94]],
  ["skywell", ["skywell", 81]],
  ["chevrolet", ["chevrolet", 98]],
  ["denza", ["denza", 84]],
  ["levc", ["levc", 97]],
  ["ssangyong", ["ssangyong", 96]],
  ["astonmartin", ["aston-martin", 107]],
  ["bentley", ["bentley", 100]],
  ["ferrari", ["ferrari", 87]],
  ["lamborghini", ["lamborghini", 86]],
  ["mclaren", ["mclaren", 100]],
  ["rollsroyce", ["rolls-royce", 88]],
  ["maserati", ["maserati", 88]],
  ["lotus", ["lotus", 85]],
  ["saab", ["saab", 100]],
  ["fisker", ["fisker", 86]],
  // Second expansion. Sources, recipes and rights: scripts/badge-pipeline/badges.json
  ["daf", ["daf", 100]],
  ["scania", ["scania", 83]],
  ["ldv", ["ldv", 100]],
  ["mitsubishifuso", ["mitsubishi-fuso", 88]],
  ["renaulttrucks", ["renault-trucks", 81]],
  ["rover", ["rover", 86]],
  ["morgan", ["morgan", 108]],
  ["caterham", ["caterham", 81]],
  ["tvr", ["tvr", 100]],
  ["noble", ["noble", 96]],
  ["ariel", ["ariel", 81]],
  ["dodge", ["dodge", 106]],
  ["chrysler", ["chrysler", 108]],
  ["cadillac", ["cadillac", 100]],
  ["gmc", ["gmc", 102]],
  ["ram", ["ram", 81]],
  ["infiniti", ["infiniti", 100]],
  ["daihatsu", ["daihatsu", 98]],
  ["proton", ["proton", 88]],
  ["perodua", ["perodua", 98]],
  ["hummer", ["hummer", 104]],
  ["lucid", ["lucid", 108]],
  ["rivian", ["rivian", 84]],
  ["nio", ["nio", 82]],
  ["zeekr", ["zeekr", 76]],
  ["hongqi", ["hongqi", 85]],
  ["seres", ["seres", 92]],
  ["baic", ["baic", 98]],
  ["dfsk", ["dfsk", 81]],
  ["aiways", ["aiways", 92]],
  ["bugatti", ["bugatti", 100]],
  ["pagani", ["pagani", 100]],
  ["koenigsegg", ["koenigsegg", 85]],
  ["rimac", ["rimac", 83]],
  ["lancia", ["lancia", 83]],
  ["acura", ["acura", 81]],
  ["austin", ["austin", 100]],
  ["triumph", ["triumph", 92]],
  ["reliant", ["reliant", 106]],
]);

function heldEnabled() {
  return heldBadgesEnabled(import.meta.env.VITE_APP_ENV, import.meta.env.VITE_VEHICLE_BADGES_ENABLED);
}

export function resolveVehicleBadge(make?: string | null) {
  const key = makeKey(make);
  if (Object.prototype.hasOwnProperty.call(badges, key)) {
    return badges[key as keyof typeof badges];
  }
  if (!badgePilotEnabled()) return null;
  const entry = extraMakes.get(key);
  if (!entry) return null;
  const [slug, width] = entry;
  const src = expansion[`../assets/badge-extension/${slug}.webp`]
    ?? (heldEnabled() ? held[`../assets/badge-held/${slug}.webp`] : undefined);
  return src ? vector(src, width) : null;
}

export type BadgeCollection = "original" | "extension" | "held" | "missing";

/** Every known manufacturer and where its artwork comes from. Used by the review gallery and tests. */
export function badgeInventory(): { name: string; collection: BadgeCollection }[] {
  return manufacturers.map(name => {
    const key = makeKey(name);
    if (Object.prototype.hasOwnProperty.call(badges, key)) return { name, collection: "original" };
    const slug = extraMakes.get(key)?.[0];
    if (slug && expansion[`../assets/badge-extension/${slug}.webp`]) return { name, collection: "extension" };
    if (slug && held[`../assets/badge-held/${slug}.webp`]) return { name, collection: "held" };
    return { name, collection: "missing" };
  });
}
