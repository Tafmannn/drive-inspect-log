/**
 * Combined-provider identity and form autofill planning (src/lib/vehicleIdentity.ts).
 * Pure; fixtures are synthetic (MOCKED), shaped like the documented provider payloads.
 */
import { describe, expect, it } from "vitest";
import { catalogueMake, catalogueModel, normalizeMake, planAutofill, resolveVehicleIdentity, stripMakeFromModel } from "@/lib/vehicleIdentity";
import type { VehicleLookupResult } from "@/lib/vehicleLookupApi";

const dvla: VehicleLookupResult = { success: true, dvlaStatus: "available", registration: "AB21CDE", make: "LAND ROVER", colour: "WHITE", year: "2016", fuelType: "DIESEL", engineCapacity: 1999, checkedAt: "2026-12-04T10:00:00Z" };
const history = { status: "available" as const, registration: "AB21CDE", make: "LAND ROVER", model: "RANGE ROVER EVOQUE", colour: "White", fuelType: "Diesel", engineSize: "1999", manufactureDate: "2016-09-01", tests: [] };
const empty = { make: "", model: "", colour: "", year: "" };

describe("make and model normalisation", () => {
  it.each([
    ["MERCEDES", "Mercedes-Benz"], ["MERCEDES-BENZ", "Mercedes-Benz"], ["mercedes benz", "Mercedes-Benz"],
    ["VW", "Volkswagen"], ["LANDROVER", "Land Rover"], ["LAND ROVER", "Land Rover"], ["CITROËN", "Citroen"], ["DS AUTOMOBILES", "DS"],
  ])("%s → catalogue %s", (raw, expected) => expect(catalogueMake(raw)).toBe(expected));
  it("leaves unknown makes unmatched", () => expect(catalogueMake("LEVC")).toBeUndefined());
  it("compares makes by meaning, not spelling", () => expect(normalizeMake("Mercedes-Benz")).toBe(normalizeMake("MERCEDES")));
  it("strips a duplicated manufacturer but preserves multi-word models", () => {
    expect(stripMakeFromModel("FORD", "FORD FOCUS")).toBe("FOCUS");
    expect(stripMakeFromModel("MERCEDES-BENZ", "MERCEDES BENZ C-CLASS")).toBe("C-CLASS");
    expect(stripMakeFromModel("LAND ROVER", "RANGE ROVER EVOQUE")).toBe("RANGE ROVER EVOQUE");
    expect(stripMakeFromModel("LAND ROVER", "LAND ROVER")).toBe("LAND ROVER");
  });
  it("maps provider models onto the catalogue regardless of case or punctuation", () => {
    expect(catalogueModel("LAND ROVER", "RANGE ROVER EVOQUE")).toBe("Range Rover Evoque");
    expect(catalogueModel("MERCEDES", "C CLASS")).toBe("C-Class");
    expect(catalogueModel("VOLKSWAGEN", "GOLF GT TDI")).toBeUndefined();
  });
});

describe("resolveVehicleIdentity", () => {
  it("combines DVLA identity with the DVSA model", () => {
    const id = resolveVehicleIdentity({ ...dvla, motHistory: history }, "AB21 CDE");
    expect(id).toMatchObject({ make: { value: "Land Rover", source: "DVLA" }, model: { value: "Range Rover Evoque", source: "DVSA" },
      colour: { value: "White", source: "DVLA" }, year: { value: "2016", source: "DVLA" }, engineCapacity: { value: 1999, source: "DVLA" }, conflicts: [] });
  });
  it("fills the model from DVSA when DVLA fails", () => {
    const id = resolveVehicleIdentity({ success: false, dvlaStatus: "unavailable", registration: "AB21CDE", error: "x", motHistory: history }, "AB21CDE");
    expect(id).toMatchObject({ dvlaMatched: false, dvsaMatched: true, make: { value: "Land Rover", source: "DVSA" }, model: { value: "Range Rover Evoque" }, year: { value: "2016", source: "DVSA" } });
  });
  it("keeps DVLA identity when DVSA fails or has no record", () => {
    for (const status of ["unavailable", "not_found"] as const) {
      const id = resolveVehicleIdentity({ ...dvla, motHistory: { status } }, "AB21CDE");
      expect(id.make?.value).toBe("Land Rover");
      expect(id.model).toBeUndefined();
    }
  });
  it("supports a vehicle missing from both providers", () => {
    expect(resolveVehicleIdentity({ success: false, registration: "AB21CDE", motHistory: { status: "not_found" } }, "AB21CDE")).toEqual({ conflicts: [], dvlaMatched: false, dvsaMatched: false });
  });
  it("withholds make and model when providers disagree, with a warning", () => {
    const id = resolveVehicleIdentity({ ...dvla, motHistory: { ...history, make: "FORD", model: "FOCUS" } }, "AB21CDE");
    expect(id.make).toBeUndefined(); expect(id.model).toBeUndefined();
    expect(id.conflicts[0]).toMatch(/DVLA reports make LAND ROVER but DVSA reports FORD/);
  });
  it("does not treat alias spellings as a conflict", () => {
    const id = resolveVehicleIdentity({ ...dvla, make: "MERCEDES-BENZ", motHistory: { ...history, make: "MERCEDES", model: "C CLASS" } }, "AB21CDE");
    expect(id.conflicts).toEqual([]); expect(id.model?.value).toBe("C-Class");
  });
  it("flags colour disagreements but not case differences", () => {
    expect(resolveVehicleIdentity({ ...dvla, motHistory: history }, "AB21CDE").conflicts).toEqual([]);
    expect(resolveVehicleIdentity({ ...dvla, motHistory: { ...history, colour: "Black" } }, "AB21CDE").conflicts[0]).toMatch(/Colour differs/);
  });
  it("ignores either provider's record for a different registration", () => {
    const id = resolveVehicleIdentity({ ...dvla, registration: "ZZ99ZZZ", motHistory: history }, "AB21CDE");
    expect(id.dvlaMatched).toBe(false);
    expect(resolveVehicleIdentity({ ...dvla, motHistory: { ...history, registration: "ZZ99ZZZ" } }, "AB21CDE").model).toBeUndefined();
  });
  it("tolerates missing and malformed values", () => {
    const id = resolveVehicleIdentity({ success: true, registration: "AB21CDE", make: "  ", colour: undefined, year: "20x6", engineCapacity: -1, motHistory: { status: "available", registration: "AB21CDE", model: "", engineSize: "abc" } }, "AB21CDE");
    expect(id).toEqual({ conflicts: [], dvlaMatched: true, dvsaMatched: true });
  });
});

describe("planAutofill — manual entries win", () => {
  const id = resolveVehicleIdentity({ ...dvla, motHistory: history }, "AB21CDE");
  it("fills empty fields", () => {
    expect(planAutofill(id, empty, {})).toEqual({ apply: { make: "Land Rover", model: "Range Rover Evoque", colour: "White", year: "2016" }, kept: [] });
  });
  it("keeps values the user typed and reports them", () => {
    const r = planAutofill(id, { make: "Land Rover", model: "Evoque HSE", colour: "Pearl", year: "" }, {});
    expect(r).toEqual({ apply: { year: "2016" }, kept: ["model", "colour"] });
  });
  it("replaces values the previous lookup wrote", () => {
    const r = planAutofill(id, { make: "Ford", model: "Focus", colour: "Blue", year: "2019" }, { make: "Ford", model: "Focus", colour: "Blue", year: "2019" });
    expect(r.apply).toEqual({ make: "Land Rover", model: "Range Rover Evoque", colour: "White", year: "2016" });
  });
  it("never pairs a new make with the user's model", () => {
    const r = planAutofill(id, { make: "", model: "Focus", colour: "", year: "" }, {});
    expect(r.apply.make).toBeUndefined(); expect(r.kept).toContain("make");
  });
  it("clears an autofilled model when only the make is known", () => {
    const makeOnly = resolveVehicleIdentity({ ...dvla, motHistory: { status: "unavailable" } }, "AB21CDE");
    expect(planAutofill(makeOnly, { make: "Ford", model: "Focus", colour: "", year: "" }, { make: "Ford", model: "Focus" }).apply).toMatchObject({ make: "Land Rover", model: "" });
  });
  it("overwrites everything when the user asks", () => {
    expect(planAutofill(id, { make: "Ford", model: "Focus", colour: "Pearl", year: "1999" }, {}, true)).toEqual({ apply: { make: "Land Rover", model: "Range Rover Evoque", colour: "White", year: "2016" }, kept: [] });
  });
  it("does nothing when values already match", () => {
    expect(planAutofill(id, { make: "Land Rover", model: "Range Rover Evoque", colour: "White", year: "2016" }, {})).toEqual({ apply: {}, kept: [] });
  });
});
