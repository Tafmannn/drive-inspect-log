/**
 * Turns the text read from Movex app screenshots into booking details. Pure.
 *
 * The app's layout is fixed: a grey label on the left, its value on the right,
 * under a section heading. Each picture is read twice (as it is, and with the
 * contrast raised so the grey labels show); values come from the first reading
 * and labels from the second. A detail that can't be placed is left out, never
 * guessed, and two readings that disagree are reported.
 *
 * Positions are in thousandths of the picture's width.
 */
import { normalizeUkPostcode } from "@/features/jobs/bookingValidation";
import { CAR_MAKES } from "@/lib/carData";
import { isValidUkPostcode } from "@/lib/mapsApi";

export interface ReadLine { text: string; confidence: number; x0: number; x1: number; y0: number; y1: number }
export interface ScreenReading { plain: ReadLine[]; contrast: ReadLine[]; /** Heights of the red "R" return markers. */ redMarks: number[] }

export interface ReadStop {
  contact_name?: string; contact_phone?: string; company?: string;
  address_line1?: string; address_line2?: string; city?: string; postcode?: string;
}
export interface ReadCar { vehicle_reg: string; vehicle_make?: string; vehicle_model?: string; vehicle_colour?: string; isReturn: boolean }
export interface MovexScreens {
  jobId: string | null;
  price: number | null;
  pickup: ReadStop;
  delivery: ReadStop;
  cars: ReadCar[];
  /** Field names ("pickup.city", "car1.vehicle_reg") to look at again, because the reading was faint or two pictures disagreed. */
  unsure: Set<string>;
}

const STOP_LABELS = { contact: "contact_name", company: "company", address: "address", "city/town": "city", postcode: "postcode", telephone: "contact_phone" } as const;
type StopKey = (typeof STOP_LABELS)[keyof typeof STOP_LABELS];
const OTHER_LABELS = ["job id", "username", "request type", "service type", "movement type", "no of vehicles", "driving distance", "earliest collection",
  "latest delivery", "duration (approx)", "notes", "valid mot/roadworthy", "drive onto transporter", "price", "date"];
const LABELS = new Set<string>([...Object.keys(STOP_LABELS), ...OTHER_LABELS]);
const SURE = 75;

const middle = (l: ReadLine) => (l.y0 + l.y1) / 2;
const clean = (t: string) => t.replace(/\s+/g, " ").trim();
const key = (t: string) => clean(t).toLowerCase();

/** Current-style plates only: put digits and letters where each belongs (0/O, 1/I and so on). */
export function tidyRegistration(text: string): string {
  const r = text.toUpperCase().replace(/[^A-Z0-9]/g, "");
  if (r.length !== 7) return r;
  const digit: Record<string, string> = { O: "0", Q: "0", I: "1", L: "1", Z: "2", S: "5", B: "8", G: "6" };
  const letter: Record<string, string> = { "0": "O", "1": "I", "2": "Z", "5": "S", "8": "B", "6": "G" };
  const fixed = [...r].map((c, i) => (i === 2 || i === 3 ? digit[c] ?? c : letter[c] ?? c)).join("");
  return /^[A-Z]{2}\d{2}[A-Z]{3}$/.test(fixed) ? fixed : r;
}

function tidyPhone(text: string): string | null {
  const p = text.replace(/[^\d+]/g, "");
  return /^(?:0\d{9,10}|\+44\d{9,10})$/.test(p) ? p : null;
}

const titled = (t: string) => (t === t.toUpperCase() ? t.toLowerCase().replace(/(^|[\s'-])([a-z])/g, (_, a: string, b: string) => a + b.toUpperCase()) : t);

/** The app's own spelling of a make (BMW, not Bmw). */
const makeName = (t: string) => CAR_MAKES.find((m) => m.toLowerCase() === t.toLowerCase()) ?? titled(t);

/** Labels as read twice are nearly the same; the clearer reading wins. */
function labelsOf(screen: ScreenReading): ReadLine[] {
  const found: ReadLine[] = [];
  for (const l of [...screen.contrast, ...screen.plain]) {
    if (l.x0 > 130 || !LABELS.has(key(l.text))) continue;
    if (!found.some((f) => Math.abs(middle(f) - middle(l)) < 15)) found.push(l);
  }
  return found.sort((a, b) => a.y0 - b.y0);
}

type Section = "pickup" | "delivery" | "job" | "none";
const HEADINGS: [RegExp, Section][] = [
  [/^collection details$/i, "pickup"], [/^delivery details$/i, "delivery"], [/^job details$/i, "job"], [/^(vehicles?|customer) details$/i, "none"],
];
const headingOf = (text: string): Section | null => HEADINGS.find(([re]) => re.test(clean(text)))?.[1] ?? null;

interface Row { label: string; values: ReadLine[]; section: Section | null }

function rowsOf(screen: ScreenReading): Row[] {
  const labels = labelsOf(screen);
  const headings = [...screen.plain, ...screen.contrast].filter((l) => l.x0 < 100).flatMap((l) => {
    const section = headingOf(l.text);
    return section ? [{ y: middle(l), section }] : [];
  }).sort((a, b) => a.y - b.y);
  // The value column. Contrast is only used where the first reading has nothing at that height.
  const rights = screen.plain.filter((l) => l.x1 > 880 && l.x0 > 380 && l.confidence > 45);
  for (const l of screen.contrast) {
    if (l.x1 > 880 && l.x0 > 380 && l.confidence > 45 && !rights.some((r) => Math.abs(middle(r) - middle(l)) < 15)) rights.push(l);
  }
  return labels.map((label, i) => {
    const at = middle(label);
    const edge = (other: ReadLine | undefined, side: 1 | -1) =>
      other && Math.abs(middle(other) - at) < 200 ? (at + middle(other)) / 2 : at + side * 57;
    const top = edge(labels[i - 1], -1);
    const bottom = edge(labels[i + 1], 1);
    const above = headings.filter((h) => h.y < at).pop();
    const below = headings.find((h) => h.y > at);
    // A card scrolled past its own heading is the one before the next heading.
    const section = above?.section ?? (below?.section === "delivery" ? "pickup" : below?.section === "none" || below?.section === "pickup" ? "job" : null);
    return { label: key(label.text), section, values: rights.filter((r) => middle(r) > top && middle(r) < bottom).sort((a, b) => a.y0 - b.y0) };
  });
}

function carsOf(screen: ScreenReading) {
  const lines = screen.plain;
  const starts = lines.filter((l) => /^vehicle \d+$/i.test(clean(l.text)) && l.x0 < 250).sort((a, b) => a.y0 - b.y0);
  return starts.flatMap((start, i) => {
    const end = starts[i + 1]?.y0 ?? Infinity;
    const inside = lines.filter((l) => l.y0 > start.y1 && l.y0 < end).sort((a, b) => a.y0 - b.y0);
    const plate = inside.map((l) => ({ l, m: /^([A-Z0-9 ]{2,9}?)\s*[/|]\s*([A-Z0-9]{8,})$/i.exec(clean(l.text)) })).find((x) => x.m);
    if (!plate?.m) return [];
    const heading = inside.filter((l) => l.y0 < plate.l.y0 && l.x0 < 400);
    // The electric symbol beside a model is read as a stray character or two ("y 4 IX XDRIVE40").
    // Names are in capitals, and "3 SERIES" is a real one.
    const model = heading[1] ? clean(heading[1].text).replace(/^(?:[^A-Z\s]\s+(?!SERIES\b|CLASS\b))+/, "") : undefined;
    const colourLabel = inside.find((l) => key(l.text) === "colour");
    const colour = colourLabel && inside.find((l) => Math.abs((l.x0 + l.x1) / 2 - (colourLabel.x0 + colourLabel.x1) / 2) < 40 && colourLabel.y0 - l.y0 > 0 && colourLabel.y0 - l.y0 < 70);
    // The marker sits at the top of its own card, just above "VEHICLE 2".
    const isReturn = screen.redMarks.some((y) => y > start.y0 - 130 && y < start.y1 + 40);
    return [{
      number: Number(/\d+/.exec(start.text)?.[0]), confidence: plate.l.confidence,
      car: {
        vehicle_reg: tidyRegistration(plate.m[1]), isReturn,
        vehicle_make: heading[0] ? makeName(clean(heading[0].text)) : undefined, vehicle_model: model,
        vehicle_colour: colour ? titled(clean(colour.text)) : undefined,
      } as ReadCar,
    }];
  });
}

/** `route` is the job's own route, used to place a card whose heading was scrolled away and to check the reading. */
export function readMovexScreens(screens: ScreenReading[], route: { from: string | null; to: string | null }): MovexScreens {
  const unsure = new Set<string>();
  const out: MovexScreens = { jobId: null, price: null, pickup: {}, delivery: {}, cars: [], unsure };
  const seen = new Map<string, ReadLine[][]>();
  const add = (name: string, values: ReadLine[]) => { if (values.length) seen.set(name, [...(seen.get(name) ?? []), values]); };
  const pc = (v: string) => v.replace(/\s/g, "").toUpperCase();

  for (const screen of screens) {
    const rows = rowsOf(screen);
    const orphan = rows.find((r) => r.section === null && r.label === "postcode")?.values[0];
    const placed: Section | null = orphan ? (route.from && pc(orphan.text) === pc(route.from) ? "pickup" : route.to && pc(orphan.text) === pc(route.to) ? "delivery" : null) : null;
    for (const row of rows) {
      const section = row.section ?? placed;
      if (row.label === "job id") add("jobId", row.values);
      else if (row.label === "price") add("price", row.values);
      else if ((section === "pickup" || section === "delivery") && row.label in STOP_LABELS) add(`${section}.${STOP_LABELS[row.label as keyof typeof STOP_LABELS]}`, row.values);
    }
    // The first card shows the number again, larger.
    const top = screen.plain.find((l) => l.x0 < 130 && /^\d{6,9}$/.test(clean(l.text)));
    if (top) add("jobId", [top]);
    for (const { number, car, confidence } of carsOf(screen)) {
      const name = `car${number}.vehicle_reg`;
      const before = out.cars[number - 1];
      if (before && before.vehicle_reg !== car.vehicle_reg) unsure.add(name);
      if (confidence < SURE) unsure.add(name);
      out.cars[number - 1] = before ? { ...car, ...before, isReturn: before.isReturn || car.isReturn } : car;
    }
  }
  out.cars = out.cars.filter(Boolean);

  /** The fullest reading of a detail: a card cut off by the edge of a picture has fewer lines. */
  const best = (name: string, tidy: (lines: string[]) => string | null): string | undefined => {
    const readings = (seen.get(name) ?? []).flatMap((lines) => {
      const value = tidy(lines.map((l) => clean(l.text)));
      return value ? [{ value, confidence: Math.min(...lines.map((l) => l.confidence)) }] : [];
    });
    if (!readings.length) return undefined;
    readings.sort((a, b) => b.value.length - a.value.length || b.confidence - a.confidence);
    const top = readings[0];
    const flat = (v: string) => v.toLowerCase().replace(/[^a-z0-9]/g, "");
    if (top.confidence < SURE || readings.some((r) => !flat(top.value).includes(flat(r.value)))) unsure.add(name);
    return top.value;
  };

  out.jobId = best("jobId", (l) => /^\d{5,12}$/.exec(l[0])?.[0] ?? null) ?? null;
  const price = best("price", (l) => /£\s?([\d,]+(?:\.\d{1,2})?)/.exec(l.join(" "))?.[1]?.replace(/,/g, "") ?? null);
  out.price = price ? Number(price) : null;

  for (const side of ["pickup", "delivery"] as const) {
    const stop: ReadStop = {};
    const read = (k: StopKey, tidy: (lines: string[]) => string | null) => best(`${side}.${k}`, tidy);
    const words = (l: string[]) => l.join(" ") || null;
    stop.contact_name = read("contact_name", words);
    stop.company = read("company", words);
    const town = read("city", words);
    if (town) stop.city = titled(town);
    const postcode = read("postcode", (l) => (isValidUkPostcode(l.join("")) ? normalizeUkPostcode(l.join("")) : null));
    if (postcode) {
      stop.postcode = postcode;
      // Checked against the email, so a faint reading that matches is certain.
      const expected = side === "pickup" ? route.from : route.to;
      if (expected && pc(expected) === pc(postcode)) unsure.delete(`${side}.postcode`);
    }
    stop.contact_phone = read("contact_phone", (l) => tidyPhone(l.find((x) => tidyPhone(x)) ?? ""));
    const address = read("address", (l) => l.join("\n") || null);
    if (address) {
      const [first, ...rest] = address.split("\n");
      const suffix = town ? new RegExp(`,?\\s*${town.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "i") : null;
      const line1 = suffix && rest.length === 0 ? first.replace(suffix, "") || first : first;
      stop.address_line1 = line1.replace(/,$/, "");
      if (rest.length) stop.address_line2 = rest.join(", ");
    }
    for (const k of Object.keys(stop) as (keyof ReadStop)[]) if (stop[k] === undefined) delete stop[k];
    out[side] = stop;
  }
  return out;
}

/** Why these pictures can't be used for this job, in plain words. Null when they can. */
export function wrongJob(read: MovexScreens, job: { movexJobId: string; from: string | null; to: string | null }): string | null {
  if (read.jobId && read.jobId !== job.movexJobId) return `These screenshots are for Movex job ${read.jobId}, not ${job.movexJobId}.`;
  const same = (a: string | undefined, b: string | null) => !a || !b || a.replace(/\s/g, "") === b.replace(/\s/g, "").toUpperCase();
  if (!same(read.pickup.postcode, job.from) || !same(read.delivery.postcode, job.to)) {
    return `The postcodes in these screenshots don't match this job (${job.from} to ${job.to}).`;
  }
  return null;
}
