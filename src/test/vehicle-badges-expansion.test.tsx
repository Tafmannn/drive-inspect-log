// @vitest-environment jsdom
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, within } from "@testing-library/react";
import register from "../../scripts/badge-pipeline/badges.json";
import { CAR_MAKES } from "@/lib/carData";
import { AdminJobCard } from "@/components/AdminJobCard";
import { DriverJobCard } from "@/components/DriverJobCard";
import { JobHeaderCard } from "@/components/ui-kit/JobHeaderCard";
import { VehicleBrandBadge } from "@/components/ui-kit/VehicleBrandBadge";
import { filterBadges, categoryOf } from "@/features/badge-review/galleryModel";
import { heldBadgesEnabled } from "@/lib/badgePolicy";
import { deriveJobSummary } from "@/lib/driverJobSummary";
import type { Job } from "@/lib/types";
import { manufacturers, makeKey, vehicleDisplayName } from "@/lib/vehicleDisplay";
import { badgeInventory, resolveVehicleBadge } from "@/lib/vehicleBadges";

const root = process.cwd();
const withArt = register.badges.filter(b => b.source);
const withoutArt = register.badges.filter(b => !b.source);
const src = (make: string) => resolveVehicleBadge(make)?.src;

function env(app: string | undefined, flag: string | undefined) {
  vi.stubEnv("VITE_APP_ENV", app);
  vi.stubEnv("VITE_VEHICLE_BADGES_ENABLED", flag);
}

/** Width, height and alpha flag straight from the WebP container. */
function webpInfo(file: Buffer) {
  expect(file.toString("latin1", 0, 4)).toBe("RIFF");
  expect(file.toString("latin1", 8, 12)).toBe("WEBP");
  expect(file.readUInt32LE(4) + 8).toBe(file.length);
  expect(file.toString("latin1", 12, 16)).toBe("VP8X");
  return { alpha: (file[20] & 0x10) !== 0, exif: (file[20] & 0x0c) !== 0, width: file.readUIntLE(24, 3) + 1, height: file.readUIntLE(27, 3) + 1 };
}

describe("second manufacturer expansion", () => {
  beforeEach(() => env("staging", "true"));
  afterEach(() => vi.unstubAllEnvs());

  it("registers 111 manufacturers without duplicate identities", () => {
    expect(manufacturers).toHaveLength(111);
    expect(new Set(manufacturers.map(makeKey)).size).toBe(111);
    expect(register.badges).toHaveLength(40);
    const inventory = badgeInventory();
    const count = (c: string) => inventory.filter(b => b.collection === c).length;
    expect([count("original"), count("extension")]).toEqual([21, 50]);
    expect(count("held")).toBe(withArt.length);
    expect(inventory.filter(b => b.collection === "missing").map(b => b.name).sort()).toEqual(withoutArt.map(b => b.name).sort());
  });

  it("gives every badge its own artwork on staging", () => {
    const urls = badgeInventory().filter(b => b.collection !== "missing").map(b => src(b.name));
    expect(urls.every(Boolean)).toBe(true);
    expect(new Set(urls).size).toBe(urls.length);
  });

  it.each(withArt.map(b => [b.name, b.slug]))("resolves %s through case, spacing and hyphen variants", (name, slug) => {
    for (const v of [name, name.toUpperCase(), name.toLowerCase(), `  ${name}  `, name.replace(/ /g, "   "), name.replace(/ /g, "-")]) {
      expect(src(v), v).toContain(`${slug}.webp`);
    }
    expect(src(`${name} Demo`)).toBeUndefined();
  });

  it.each([
    ["DAF TRUCKS", "DAF"], ["RAM TRUCKS", "RAM"], ["LUCID MOTORS", "Lucid"], ["RIVIAN AUTOMOTIVE", "Rivian"],
    ["CATERHAM CARS", "Caterham"], ["Rimac Automobili", "Rimac"], ["FUSO", "Mitsubishi Fuso"],
    ["merc", "Mercedes-Benz"], ["Mercedes-AMG", "Mercedes-Benz"], ["ALFA", "Alfa Romeo"], ["Chevy", "Chevrolet"],
    ["ISUZU TRUCKS", "Isuzu"], ["GREAT WALL", "GWM"], ["MG MOTOR UK", "MG"], ["L.D.V.", "LDV"], ["Rolls_Royce", "Rolls-Royce"],
  ])("treats %s as %s", (alias, name) => {
    expect(makeKey(alias)).toBe(makeKey(name));
    expect(src(alias)).toBe(src(name));
  });

  it("never confuses neighbouring marques", () => {
    for (const [a, b] of [["Rover", "Land Rover"], ["Renault Trucks", "Renault"], ["Mitsubishi Fuso", "Mitsubishi"],
      ["Austin", "Aston Martin"], ["GMC", "Chevrolet"], ["GMC", "Cadillac"], ["LDV", "MAXUS"], ["DAF", "Dacia"]]) {
      expect(makeKey(a)).not.toBe(makeKey(b));
      expect(src(b), b).toBeTruthy();
      expect(src(a), a).not.toBe(src(b));
    }
    for (const make of ["MG Rover", "Austin Rover", "Austin Morris", "Leyland DAF", "Range Rover", "Triumph Motorcycles",
      "Rambler", "Opel", "Lucide", "ProtonMail", "Tramontana", "Lancia/Autobianchi", "!!!", "\u0000", "🚗", " \t\n "]) {
      expect(resolveVehicleBadge(make), make).toBeNull();
    }
  });

  it("shows the neutral icon for makes without artwork", () => {
    for (const { name } of withoutArt) {
      const view = render(<VehicleBrandBadge make={name} />);
      expect(view.container.querySelector("img"), name).toBeNull();
      expect(view.container.querySelector("svg"), name).toBeTruthy();
      view.unmount();
    }
  });

  it("has artwork for every make offered on the job form", () => {
    const missing = CAR_MAKES.filter(make => !src(make));
    expect(missing).toEqual([]);
  });

  it("keeps the register width and the resolver width in step", () => {
    for (const b of withArt) expect(resolveVehicleBadge(b.name)?.width, b.name).toBe(b.width);
  });

  it("only tidies the label and keeps the model text", () => {
    expect(vehicleDisplayName("DAF TRUCKS", "DAF LF 180")).toBe("DAF LF 180");
    expect(vehicleDisplayName("ROVER", "ROVER 75")).toBe("Rover 75");
    expect(vehicleDisplayName("Range Rover", "Sport")).toBe("Range Rover Sport");
  });

  it.each(withArt.map(b => b.name))("renders %s at each size and falls back when it fails", make => {
    const view = render(<VehicleBrandBadge make={make} />);
    const slot = view.getByTestId("vehicle-brand-badge");
    view.rerender(<VehicleBrandBadge compact make={make} />);
    expect(slot.classList.contains("size-11")).toBe(true);
    view.rerender(<VehicleBrandBadge compact inline make={make} />);
    expect(slot.className).toContain("h-8 w-9");
    fireEvent.error(slot.querySelector("img")!);
    expect(slot.querySelector("img")).toBeNull();
    expect(slot.querySelector("svg")).toBeTruthy();
    view.unmount();
  });

  it.each(["STANDARD", "RETURN", "EXCHANGE"])("shows the badge on %s job cards", type => {
    const job = { id: "demo", external_job_number: "DEMO", vehicle_reg: "AX24 DEM", vehicle_make: "SCANIA", vehicle_model: "R450",
      status: "assigned", job_type: type, job_date: "2026-02-10", updated_at: "2026-02-10T12:00:00Z", driver_id: null,
      resolvedDriverName: null, pickup_city: "Leeds", pickup_postcode: "LS1", delivery_city: "York", delivery_postcode: "YO1" };
    render(<>
      <AdminJobCard job={job} onView={vi.fn()} onAssign={vi.fn()} />
      <DriverJobCard summary={deriveJobSummary(job as unknown as Job, false)} onCardClick={vi.fn()} onPrimaryAction={vi.fn()} />
      <JobHeaderCard compact jobRef="DEMO" vehicleReg="AX24 DEM" make="SCANIA" model="R450" status={{ label: "READY", backgroundColor: "#fff", color: "#000" }} />
    </>);
    const slots = screen.getAllByTestId("vehicle-brand-badge");
    expect(slots).toHaveLength(3);
    for (const slot of slots) expect(slot.querySelector("img")?.getAttribute("src")).toContain("scania.webp");
    expect(screen.getAllByText("Scania R450")).toHaveLength(3);
  });
});

describe("rights hold", () => {
  afterEach(() => vi.unstubAllEnvs());

  it.each([["production", undefined], ["production", "true"], [undefined, undefined], ["staging", "false"], ["staging", undefined], ["preview", "true"]])(
    "withholds uncleared artwork for env %s and flag %s", (app, flag) => {
      env(app, flag);
      vi.stubEnv("PROD", true);
      expect(heldBadgesEnabled(app, flag)).toBe(false);
      for (const b of withArt) expect(resolveVehicleBadge(b.name), b.name).toBeNull();
    });

  it("still shows the released 71 in production", () => {
    env("production", undefined);
    const released = badgeInventory().filter(b => b.collection === "original" || b.collection === "extension");
    expect(released).toHaveLength(71);
    for (const b of released) expect(src(b.name), b.name).toBeTruthy();
  });

  it("keeps each file in the folder its release status allows", () => {
    for (const b of withArt) {
      expect(b.file, b.name).toBe(`src/assets/${b.releaseEligible ? "badge-extension" : "badge-held"}/${b.slug}.webp`);
      expect(existsSync(join(root, b.file!)), b.name).toBe(true);
    }
    const listed = withArt.filter(b => !b.releaseEligible).map(b => `${b.slug}.webp`).sort();
    expect(readdirSync(join(root, "src/assets/badge-held")).filter(f => f.endsWith(".webp")).sort()).toEqual(listed);
  });
});

describe("artwork integrity", () => {
  it.each(withArt.map(b => [b.name, b] as const))("%s matches its register entry", (_, b) => {
    const file = readFileSync(join(root, b.file!));
    const info = webpInfo(file);
    expect(info.alpha).toBe(true);
    expect(info.exif).toBe(false);
    expect(Math.max(info.width, info.height)).toBe(192);
    expect(b.output).toEqual({ format: "webp", width: info.width, height: info.height, bytes: file.length });
    expect(file.length).toBeLessThan(20_000);
    expect(b.source!.url).toMatch(/^https:\/\//);
    expect(b.source!.sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(b.source!.original.width).toBeGreaterThan(0);
    expect(b.source!.original.height).toBeGreaterThan(0);
    for (const field of ["artwork", "copyright", "trademark", "rights"] as const) expect(b[field], field).toBeTruthy();
  });
});

describe("badge gallery", () => {
  const all = { query: "", collection: "all", category: "all", problems: false } as const;
  const items = [{ name: "Škoda", isNew: false }, { name: "DAF", isNew: true }, { name: "Vanden Plas", isNew: true }];
  const names = (f: Partial<Parameters<typeof filterBadges>[1]>) =>
    filterBadges(items, { ...all, ...f }, { DAF: { state: "failed" }, "Vanden Plas": { state: "none" }, "Škoda": { state: "loading" } }).map(b => b.name);

  it("filters by search, collection, category and problems", () => {
    expect(names({})).toHaveLength(3);
    expect(names({ query: " skoda " })).toEqual(["Škoda"]);
    expect(names({ collection: "existing" })).toEqual(["Škoda"]);
    expect(names({ collection: "new" })).toEqual(["DAF", "Vanden Plas"]);
    expect(names({ category: "Commercial" })).toEqual(["DAF"]);
    expect(names({ problems: true })).toEqual(["DAF", "Vanden Plas"]);
    expect(categoryOf("Rover")).toBe("Historic");
  });

  it("lists all 111 manufacturers in order with working filters", async () => {
    env("staging", "true");
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue({ ok: false, headers: new Headers() }));
    const { default: Gallery } = await import("@/features/badge-review/VehicleBadgeGallery");
    render(<Gallery />);
    const tiles = screen.getAllByTestId("badge-tile");
    expect(tiles).toHaveLength(111);
    expect(tiles[0].dataset.make).toBe("Abarth");
    expect(within(tiles[0]).getAllByTestId("vehicle-brand-badge")).toHaveLength(6);
    fireEvent.change(screen.getByLabelText("Search manufacturers"), { target: { value: "scania" } });
    expect(screen.getByTestId("badge-summary").textContent).toContain("Showing 1.");
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });
});
