// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import { JobHeaderCard } from "@/components/ui-kit/JobHeaderCard";
import { VehicleBrandBadge } from "@/components/ui-kit/VehicleBrandBadge";
import { AdminJobCard } from "@/components/AdminJobCard";
import { DriverJobCard } from "@/components/DriverJobCard";
import { deriveJobSummary } from "@/lib/driverJobSummary";
import type { Job } from "@/lib/types";
import { resolveVehicleBadge } from "@/lib/vehicleBadges";

const props = {
  compact: true, jobRef: "AX0124", vehicleReg: "ND24 CGZ", make: "BMW", model: "X5",
  status: { label: "Assigned", backgroundColor: "#fff", color: "#000" },
};
const job = {
  id: "pilot", external_job_number: props.jobRef, vehicle_reg: props.vehicleReg,
  vehicle_make: "BMW", vehicle_model: "X5", driver_id: null, resolvedDriverName: null,
  pickup_city: "Leeds", pickup_postcode: "LS1", delivery_city: "York", delivery_postcode: "YO1",
  updated_at: "2026-02-10T12:00:00Z", status: "assigned",
};

describe("vehicle badge pilot", () => {
  beforeEach(() => {
    vi.stubEnv("VITE_APP_ENV", "staging");
    vi.stubEnv("VITE_VEHICLE_BADGES_ENABLED", "true");
  });
  afterEach(() => vi.unstubAllEnvs());

  it("maps exact aliases, keeping all four marks distinct", () => {
    const assets = ["B.M.W.", "Mercedes–Benz", "land rover", "PORSCHE"].map(
      make => resolveVehicleBadge(make)?.src
    );
    expect(assets.every(Boolean)).toBe(true);
    expect(new Set(assets).size).toBe(4);
    expect(resolveVehicleBadge(" Mercedes ")?.src).toBe(assets[1]);
  });

  it("covers the November 2026 UK YTD top 20 plus Porsche with distinct artwork", () => {
    const makes = [
      "Volkswagen", "Kia", "BMW", "Audi", "MG", "Ford", "Mercedes-Benz", "Toyota",
      "Škoda", "Vauxhall", "BYD", "Hyundai", "JAECOO", "Nissan", "Peugeot", "Volvo",
      "Renault", "Land Rover", "MINI", "Tesla", "Porsche",
    ];
    expect(makes).toHaveLength(21);
    for (const make of makes) {
      const view = render(<JobHeaderCard {...props} make={make} />);
      const image = view.getByTestId("vehicle-brand-badge").querySelector("img")!;
      const expectedWidth = make === "Ford" ? 122 : make === "Hyundai" ? 108 : resolveVehicleBadge(make)!.width * 1.1;
      expect(parseFloat(image.style.width)).toBeCloseTo(expectedWidth);
      expect(view.getByText(make + " X5")).toBeTruthy();
      view.unmount();
    }
    const sources = makes.map(make => resolveVehicleBadge(make)?.src);
    expect(sources.every(Boolean)).toBe(true);
    expect(new Set(sources).size).toBe(makes.length);
    expect(resolveVehicleBadge(" V.W. ")).toEqual(resolveVehicleBadge("Volkswagen"));
    expect(resolveVehicleBadge("SKODA")).toEqual(resolveVehicleBadge("Škoda"));
  });

  it.each(["VW Golf", "Audi A3", "__proto__", null, "", "Unlisted", "BMW X5", "Porsche/Fiat", "constructor", "../bmw"])(
    "does not guess the make for %s", make => expect(resolveVehicleBadge(make)).toBeNull(),
  );

  const additions = [
    "Chery", "CUPRA", "OMODA", "Citroën", "Dacia",
    "Mazda", "Suzuki", "Honda", "Geely", "Leapmotor",
    "SEAT", "Lexus", "Polestar", "Jeep", "Fiat",
    "Jaguar", "Mitsubishi", "Alfa Romeo", "Subaru", "smart",
    "Changan", "Alpine", "XPENG", "LEPAS", "AION",
    "KGM", "Genesis", "Abarth", "DS Automobiles", "INEOS",
    "MAXUS", "Isuzu", "IVECO", "MAN", "GWM",
    "Skywell", "Chevrolet", "Denza", "LEVC", "SsangYong",
    "Aston Martin", "Bentley", "Ferrari", "Lamborghini", "McLaren",
    "Rolls-Royce", "Maserati", "Lotus", "Saab", "Fisker",
  ];

  it("maps 50 additional makes to distinct local badge URLs", () => {
    const sources = additions.map(make => resolveVehicleBadge(make)?.src);
    expect(new Set(sources).size).toBe(50);
    for (const src of sources) expect(src).toMatch(/^\/.*\.webp(?:\?|$)/);
    for (const make of ["DS", "Citroen", "Alfa-Romeo", "Rolls Royce", "K.G.M.", "Great Wall Motor"]) {
      expect(resolveVehicleBadge(make)).toBeTruthy();
    }
    expect(resolveVehicleBadge("KGM")?.src).not.toBe(resolveVehicleBadge("SsangYong")?.src);
    expect(resolveVehicleBadge("Honda Civic")).toBeNull();
  });

  it.each(["production", undefined])("enables the full set in live builds with env %s", env => {
    vi.stubEnv("VITE_APP_ENV", env);
    vi.stubEnv("PROD", true);
    vi.stubEnv("VITE_VEHICLE_BADGES_ENABLED", undefined);
    const urls = additions.map(make => resolveVehicleBadge(make)?.src);
    expect(urls.every(Boolean)).toBe(true);
    expect(new Set(urls).size).toBe(50);
    expect(resolveVehicleBadge("Ford")).toBeTruthy();
    render(<JobHeaderCard {...props} make="Citroen" model="C3" />);
    expect(screen.getByText("Citroën C3")).toBeTruthy();
    expect(screen.getByTestId("vehicle-brand-badge").querySelector("img")?.getAttribute("src")).toMatch(/citroen\.webp/);
  });

  it.each([["production", "false"], ["staging", "false"], ["staging", undefined], ["preview", "true"]])(
    "keeps the extension disabled for %s with flag %s", (env, flag) => {
      vi.stubEnv("VITE_APP_ENV", env);
      vi.stubEnv("VITE_VEHICLE_BADGES_ENABLED", flag);
      expect(additions.every(make => !resolveVehicleBadge(make))).toBe(true);
    },
  );

  it.each(additions)("renders %s in both sizes and falls back on a failed load", make => {
    const view = render(<VehicleBrandBadge make={make} />);
    const slot = view.getByTestId("vehicle-brand-badge");
    expect(slot.classList.contains("size-[54px]")).toBe(true);
    view.rerender(<VehicleBrandBadge compact make={make} />);
    expect(slot.classList.contains("size-11")).toBe(true);
    const img = slot.querySelector("img")!;
    expect(img.getAttribute("src")).toBe(resolveVehicleBadge(make)?.src);
    fireEvent.error(img);
    expect(slot.querySelector("svg")).toBeTruthy();
    view.unmount();
  });

  it("shows badges by default in production", () => {
    vi.stubEnv("VITE_APP_ENV", "production");
    vi.stubEnv("VITE_VEHICLE_BADGES_ENABLED", undefined);
    render(<JobHeaderCard {...props} />);
    expect(screen.getByTestId("vehicle-brand-badge")).toBeTruthy();
  });

  it.each([["production", "false"], ["staging", "false"], ["staging", undefined], [undefined, "true"]])(
    "preserves the original layout for %s and %s", (env, flag) => {
      vi.stubEnv("VITE_APP_ENV", env);
      vi.stubEnv("VITE_VEHICLE_BADGES_ENABLED", flag);
      render(<JobHeaderCard {...props} vehicleImagePath="bmw.png" />);
      expect(screen.queryByTestId("vehicle-brand-badge")).toBeNull();
      expect(screen.getByAltText("BMW X5 illustration").closest("details")).toBeNull();
    },
  );

  it("leaves other header surfaces unchanged", () => {
    render(<JobHeaderCard {...props} compact={false} vehicleImagePath="bmw.png" />);
    expect(screen.queryByTestId("vehicle-brand-badge")).toBeNull();
    expect(screen.getByAltText("BMW X5 illustration").closest("details")).toBeNull();
  });

  it("omits invalid artwork and never guesses an unknown manufacturer", () => {
    render(<JobHeaderCard {...props} make="Unlisted" vehicleImagePath="../bad.png" />);
    expect(screen.queryByText("Vehicle illustration")).toBeNull();
    expect(screen.getByTestId("vehicle-brand-badge").querySelector("img")).toBeNull();
    expect(screen.getByText("Unlisted X5")).toBeTruthy();
  });

  it("adds the Ford badge without shortening the vehicle details", () => {
    render(<JobHeaderCard {...props} make="Ford" model="TRANSIT CUSTOM 280LIMITD EBLUE"
      colour="Grey" year={2023} client="Revillo Automotive" />);
    const title = screen.getByText("Ford Transit Custom 280LIMITD EBLUE");
    const badge = screen.getByTestId("vehicle-brand-badge");
    expect(badge.querySelector("img")?.getAttribute("src")).toBe(resolveVehicleBadge("Ford")?.src);
    // The badge centres on the full text block, so it sits beside it rather than inside the title line.
    expect(badge.parentElement?.classList.contains("items-center")).toBe(true);
    expect(badge.nextElementSibling?.contains(title)).toBe(true);
    expect(badge.nextElementSibling?.contains(screen.getByText("Revillo Automotive"))).toBe(true);
    expect(screen.getByText("Grey · 2023")).toBeTruthy();
    expect(screen.getByText("Revillo Automotive")).toBeTruthy();
  });

  it("preserves evidence, plate and progress when artwork fails", () => {
    render(<JobHeaderCard {...props} vehicleImagePath="bmw.png" rightSlot={<span>Evidence</span>}>Pickup</JobHeaderCard>);
    const image = screen.getByAltText("BMW X5 illustration");
    expect(image.closest("details")?.open).toBe(false);
    fireEvent.click(screen.getByText("Vehicle illustration"));
    expect(image.closest("details")?.open).toBe(true);
    fireEvent.error(image);
    expect(screen.queryByText("Vehicle illustration")).toBeNull();
    expect(screen.getByTestId("vehicle-brand-badge")).toBeTruthy();
    expect(screen.getByRole("img", { name: "Vehicle registration ND24 CGZ" })).toBeTruthy();
    expect(screen.getByText("Evidence")).toBeTruthy();
    expect(screen.getByText("Pickup")).toBeTruthy();
  });

  it("retains a neutral fallback and recovers on a different make", () => {
    const view = render(<VehicleBrandBadge make="BMW" />);
    const tile = screen.getByTestId("vehicle-brand-badge");
    fireEvent.error(tile.querySelector("img")!);
    expect(tile.querySelector("svg")).toBeTruthy();
    view.rerender(<VehicleBrandBadge make="Porsche" />);
    expect(tile.querySelector("img")?.getAttribute("src")).toBe(resolveVehicleBadge("Porsche")?.src);
    view.rerender(<VehicleBrandBadge make="Unlisted" />);
    expect(tile.querySelector("img")).toBeNull();
  });

  it("keeps both lists unchanged when disabled", () => {
    vi.stubEnv("VITE_VEHICLE_BADGES_ENABLED", "false");
    const summary = deriveJobSummary({ ...job, job_date: "2026-02-10" } as unknown as Job, false);
    render(<>
      <AdminJobCard job={job} onView={vi.fn()} onAssign={vi.fn()} />
      <DriverJobCard summary={summary} onCardClick={vi.fn()} onPrimaryAction={vi.fn()} />
    </>);
    expect(screen.queryByTestId("vehicle-brand-badge")).toBeNull();
    expect(screen.getAllByText("BMW X5")).toHaveLength(1);
    expect(screen.getAllByRole("img", { name: "Vehicle registration ND24 CGZ" })).toHaveLength(2);
  });

  it("shows full make, model, colour, year and company on the admin list", () => {
    render(<AdminJobCard job={{ ...job, vehicle_colour: "Grey", vehicle_year: "2023",
      client_company: "Demo Motors", client_name: "Contact" }} onView={vi.fn()} onAssign={vi.fn()} />);
    expect(screen.getByText("BMW X5")).toBeTruthy();
    expect(screen.getByText("Grey · 2023")).toBeTruthy();
    expect(screen.getByText("Demo Motors")).toBeTruthy();
    expect(screen.queryByText("Contact")).toBeNull();
  });

  it("allows footer actions without opening the admin card", () => {
    const view = vi.fn();
    const resolve = vi.fn();
    render(<AdminJobCard job={job} onView={view} onAssign={vi.fn()}
      footer={<button onClick={resolve}>Mark resolved</button>} />);
    fireEvent.click(screen.getByRole("button", { name: "Mark resolved" }));
    expect(resolve).toHaveBeenCalledOnce();
    expect(view).not.toHaveBeenCalled();
  });

  it("retains admin card navigation", () => {
    const view = vi.fn();
    render(<AdminJobCard job={job} onView={view} onAssign={vi.fn()} />);
    fireEvent.click(screen.getByTestId("vehicle-brand-badge"));
    expect(view).toHaveBeenCalledWith(job);
  });

  it("retains driver card navigation", () => {
    const view = vi.fn();
    const summary = deriveJobSummary({ ...job, job_date: "2026-02-10" } as unknown as Job, false);
    render(<DriverJobCard summary={summary} onCardClick={view} onPrimaryAction={vi.fn()} />);
    fireEvent.click(screen.getByTestId("vehicle-brand-badge"));
    expect(view).toHaveBeenCalledOnce();
  });
});

describe("metallic pilot vectors", () => {
  const artwork = import.meta.glob("../assets/badge-pilot/*.svg", {
    query: "?raw", import: "default", eager: true,
  }) as Record<string, string>;

  it("keeps all 17 vector assets self-contained and valid", () => {
    expect(Object.keys(artwork)).toHaveLength(17);
    for (const [file, source] of Object.entries(artwork)) {
      const doc = new DOMParser().parseFromString(source, "image/svg+xml");
      expect(doc.documentElement.localName, file).toBe("svg");
      expect(doc.querySelector("script, image, foreignObject, filter, style"), file).toBeNull();
      expect(doc.querySelector("path"), file).toBeTruthy();
      for (const ref of doc.querySelectorAll("use")) {
        const link = ref.getAttribute("xlink:href") ?? ref.getAttribute("href") ?? "";
        expect(link, file).toMatch(/^#p\d+$/);
        expect(doc.getElementById(link.slice(1)), file).toBeTruthy();
      }
      for (const [, id] of source.matchAll(/url\(#([\w-]+)\)/g)) {
        expect(doc.getElementById(id), file).toBeTruthy();
      }
    }
  });
});
