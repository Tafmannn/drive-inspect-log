// Combined-provider vehicle identity. Pure and unit-tested.
//
// DVLA VES is the registration authority for make, colour, year, fuel and engine,
// but it does not supply the model. DVSA MOT history supplies the model (and its own
// copy of make/colour/fuel). Each provider is used only when its record matches the
// registration being checked, so either can fail without blocking the other.
// Contradictory makes are reported and never auto-filled as if verified.

import type { VehicleLookupResult } from "./vehicleLookupApi";
import { CAR_MAKES, getModelsForMake } from "./carData";

export type IdentitySource = "DVLA" | "DVSA";
export type IdentityField<T = string> = { value: T; source: IdentitySource };
export type VehicleIdentity = {
  make?: IdentityField;
  model?: IdentityField;
  colour?: IdentityField;
  year?: IdentityField;
  fuelType?: IdentityField;
  engineCapacity?: IdentityField<number>;
  /** Plain-English contradictions between the providers (review, not verified). */
  conflicts: string[];
  dvlaMatched: boolean;
  dvsaMatched: boolean;
};

const normalizeRegistration = (value: string) => value.replace(/\s+/g, "").toUpperCase();
const clean = (v: unknown) => (typeof v === "string" && v.trim() ? v.trim() : undefined);
const fold = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toUpperCase();

// Manufacturer spellings seen across DVLA, DVSA and the job catalogue.
const MAKE_ALIASES: Record<string, string> = {
  MERCEDES: "MERCEDES BENZ",
  "MERCEDES BENZ": "MERCEDES BENZ",
  MERCEDESBENZ: "MERCEDES BENZ",
  VW: "VOLKSWAGEN",
  LANDROVER: "LAND ROVER",
  "ROLLS ROYCE": "ROLLS ROYCE",
  ROLLSROYCE: "ROLLS ROYCE",
  "DS AUTOMOBILES": "DS",
  "MG MOTOR UK": "MG",
  "MG MOTORS UK": "MG",
  "ALFA ROMEO": "ALFA ROMEO",
  ALFAROMEO: "ALFA ROMEO",
};

/** Canonical comparison key for a manufacturer name. */
export function normalizeMake(make: string | null | undefined): string {
  if (!make) return "";
  const key = fold(make).replace(/[-_./]+/g, " ").replace(/\s+/g, " ").trim();
  return MAKE_ALIASES[key] ?? MAKE_ALIASES[key.replace(/\s/g, "")] ?? key;
}

/** Comparison key for model names: letters and digits only. */
const modelKey = (s: string) => fold(s).replace(/[^A-Z0-9]/g, "");

/** Removes a leading manufacturer name from a model ("FORD FOCUS" → "FOCUS");
 *  multi-word models such as "RANGE ROVER EVOQUE" are left intact. */
export function stripMakeFromModel(make: string | null | undefined, model: string): string {
  const trimmed = model.trim().replace(/\s+/g, " ");
  const target = normalizeMake(make);
  if (!target) return trimmed;
  const words = trimmed.split(" ");
  for (let n = Math.min(3, words.length - 1); n >= 1; n--) {
    if (normalizeMake(words.slice(0, n).join(" ")) === target) return words.slice(n).join(" ");
  }
  return trimmed;
}

/** Job-form catalogue make for a provider make, if one exists. */
export function catalogueMake(make: string | null | undefined): string | undefined {
  const target = normalizeMake(make);
  return target ? CAR_MAKES.find((m) => normalizeMake(m) === target) : undefined;
}

/** Job-form catalogue model for a provider model, if one exists. */
export function catalogueModel(make: string | null | undefined, model: string | null | undefined): string | undefined {
  const known = catalogueMake(make);
  if (!known || !model) return undefined;
  const key = modelKey(model);
  return key ? getModelsForMake(known).find((m) => modelKey(m) === key) : undefined;
}

/** Readable text for an upper-case provider word list ("METALLIC GREY" → "Metallic Grey"). */
export function titleCaseWords(value: string): string {
  return value.toLowerCase().replace(/(^|[\s-])([a-z])/g, (_, p: string, c: string) => p + c.toUpperCase());
}

const sameText = (a: string, b: string) => fold(a).replace(/[^A-Z0-9]/g, "") === fold(b).replace(/[^A-Z0-9]/g, "");

export function resolveVehicleIdentity(result: VehicleLookupResult | null | undefined, registration: string): VehicleIdentity {
  const reg = normalizeRegistration(registration);
  const identity: VehicleIdentity = { conflicts: [], dvlaMatched: false, dvsaMatched: false };
  if (!result || !reg) return identity;
  const dvla = result.success && result.registration && normalizeRegistration(result.registration) === reg ? result : null;
  const h = result.motHistory;
  const dvsa = h?.status === "available" && h.registration && normalizeRegistration(h.registration) === reg ? h : null;
  identity.dvlaMatched = !!dvla;
  identity.dvsaMatched = !!dvsa;

  const dvlaMake = clean(dvla?.make);
  const dvsaMake = clean(dvsa?.make);
  const makesConflict = !!dvlaMake && !!dvsaMake && normalizeMake(dvlaMake) !== normalizeMake(dvsaMake);
  if (makesConflict) {
    identity.conflicts.push(`DVLA reports make ${dvlaMake} but DVSA reports ${dvsaMake}. Make and model were not filled; confirm the vehicle before saving.`);
  } else {
    const make = dvlaMake ?? dvsaMake;
    if (make) identity.make = { value: catalogueMake(make) ?? make, source: dvlaMake ? "DVLA" : "DVSA" };
    const rawModel = clean(dvsa?.model);
    const model = rawModel ? stripMakeFromModel(make ?? dvsaMake, rawModel) : undefined;
    if (model) identity.model = { value: catalogueModel(make, model) ?? model, source: "DVSA" };
  }

  const dvlaColour = clean(dvla?.colour);
  const dvsaColour = clean(dvsa?.colour);
  const colour = dvlaColour ?? dvsaColour;
  if (colour) identity.colour = { value: titleCaseWords(colour), source: dvlaColour ? "DVLA" : "DVSA" };
  if (dvlaColour && dvsaColour && !sameText(dvlaColour, dvsaColour))
    identity.conflicts.push(`Colour differs: DVLA ${titleCaseWords(dvlaColour)}, DVSA ${titleCaseWords(dvsaColour)}. Confirm at collection.`);

  const dvlaYear = clean(dvla?.year);
  const dvsaYear = dvsa?.manufactureDate?.slice(0, 4);
  if (dvlaYear && /^\d{4}$/.test(dvlaYear)) identity.year = { value: dvlaYear, source: "DVLA" };
  else if (dvsaYear && /^\d{4}$/.test(dvsaYear)) identity.year = { value: dvsaYear, source: "DVSA" };

  const fuel = clean(dvla?.fuelType ?? undefined) ?? clean(dvsa?.fuelType ?? undefined);
  if (fuel) identity.fuelType = { value: titleCaseWords(fuel), source: clean(dvla?.fuelType ?? undefined) ? "DVLA" : "DVSA" };

  const dvlaEngine = typeof dvla?.engineCapacity === "number" && dvla.engineCapacity > 0 ? dvla.engineCapacity : undefined;
  const dvsaEngine = dvsa?.engineSize && /^\d+$/.test(dvsa.engineSize) && Number(dvsa.engineSize) > 0 ? Number(dvsa.engineSize) : undefined;
  if (dvlaEngine ?? dvsaEngine) identity.engineCapacity = { value: (dvlaEngine ?? dvsaEngine)!, source: dvlaEngine ? "DVLA" : "DVSA" };
  return identity;
}

export type AutofillField = "make" | "model" | "colour" | "year";
export const AUTOFILL_LABEL: Record<AutofillField, string> = { make: "Make", model: "Model", colour: "Colour", year: "Year" };

/**
 * Decides which form fields a lookup may write. A field is written when it is
 * empty or still holds the value the previous lookup put there; anything the user
 * typed or chose is kept unless `overwrite` is set (explicit "use lookup details").
 * Make and model are one unit: if the user set either, both are kept, so a model
 * is never left paired with a different manufacturer.
 */
export function planAutofill(
  identity: VehicleIdentity,
  current: Record<AutofillField, string>,
  lastAutofilled: Partial<Record<AutofillField, string>>,
  overwrite = false,
): { apply: Partial<Record<AutofillField, string>>; kept: AutofillField[] } {
  const apply: Partial<Record<AutofillField, string>> = {};
  const kept: AutofillField[] = [];
  const userSet = (field: AutofillField) => {
    const now = current[field].trim();
    const ours = lastAutofilled[field];
    return !!now && !(ours !== undefined && sameText(now, ours));
  };
  const offered = (field: AutofillField) => identity[field]?.value;
  const differs = (field: AutofillField) => !sameText(current[field], offered(field)!);

  // Make + model as a pair.
  if (offered("make")) {
    const pairManual = userSet("make") || userSet("model");
    const pairDiffers = differs("make") || (offered("model") ? differs("model") : !!current.model.trim() && normalizeMake(current.make) !== normalizeMake(offered("make")));
    if (overwrite || !pairManual) {
      if (current.make !== offered("make")) apply.make = offered("make");
      const model = offered("model") ?? (normalizeMake(current.make) === normalizeMake(offered("make")) ? current.model : "");
      if (current.model !== model) apply.model = model;
    } else if (pairDiffers) {
      if (differs("make")) kept.push("make");
      if (offered("model") && differs("model")) kept.push("model");
    }
  }
  for (const field of ["colour", "year"] as const) {
    if (!offered(field)) continue;
    if (overwrite || !userSet(field)) { if (current[field] !== offered(field)) apply[field] = offered(field); }
    else if (differs(field)) kept.push(field);
  }
  return { apply, kept };
}
