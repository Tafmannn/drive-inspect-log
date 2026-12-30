import type { Inspection, Photo } from "@/lib/types";
import { describe, it, expect } from "vitest";
import { evaluateInvoiceReadiness } from "@/lib/invoiceReadiness";

const base = {
  id: "j1", status: "completed", total_price: 220, client_id: "c1",
  client_name: "Revilo", client_company: "Revilo", client_email: "a@b.co",
};
const ph = (type: string, run = "r1"): Photo => ({
  id: type, job_id: "j1", type, url: `u/${type}`, run_id: run, created_at: "2026-11-19",
  inspection_id: null, thumbnail_url: null, backend: "internal", backend_ref: null, label: null,
});
const insp = (type: Inspection["type"]): Inspection => ({
  id: type, job_id: "j1", type, driver_signature_url: "d", customer_signature_url: "c",
  created_at: "2026-11-19", updated_at: "2026-11-19", has_damage: false,
  odometer: null, fuel_level_percent: null, vehicle_condition: null,
  light_condition: null, oil_level_status: null, water_level_status: null,
  notes: null, handbook: null, service_book: null,
  mot: null, v5: null, parcel_shelf: null,
  spare_wheel_status: null, tool_kit: null, tyre_inflation_kit: null,
  locking_wheel_nut: null, sat_nav_working: null, alloys_or_trims: null,
  alloys_damaged: null, wheel_trims_damaged: null, number_of_keys: null,
  ev_charging_cables: null, aerial: null, customer_paperwork: null,
  inspected_at: null, inspected_by_name: null, customer_name: null,
});

describe("invoice readiness evidence inputs", () => {
  it("is blocked red when the job carries no photos/inspections (the bug)", () => {
    const r = evaluateInvoiceReadiness({ job: { ...base, current_run_id: "r1" }, alreadyInvoiced: false });
    expect(r.ready).toBe(false);
  });
  it("is not blocked on evidence when photos and inspections are supplied", () => {
    const r = evaluateInvoiceReadiness({
      job: { ...base, current_run_id: "r1", photos: [ph("pickup_front"), ph("delivery_front")], inspections: [insp("pickup"), insp("delivery")] },
      alreadyInvoiced: false,
    });
    expect(r.blockers.map((b) => b.code)).not.toContain("evidence_red_or_critical");
  });
});
