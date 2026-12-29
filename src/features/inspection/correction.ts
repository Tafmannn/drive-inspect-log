import { isReopenedInspection } from "@/lib/inspectionTransitions";
import { FUEL_PERCENT_TO_LABEL, type InspectionType, type JobWithRelations } from "@/lib/types";
import { PHOTO_TYPES_BY_INSPECTION, type InspectionFormState } from "./inspectionFormConfig";

type Tagged = { run_id?: string | null; archived_at?: string | null };
export function correctionEvidence(job: JobWithRelations | undefined, type: InspectionType) {
  if (!job || !isReopenedInspection(type, job.status)) return;
  const current = (job as { current_run_id?: string | null }).current_run_id;
  const active = (row: Tagged) => !row.archived_at && (!current || row.run_id === current);
  const inspection = job.inspections?.find(i =>
    i.job_id === job.id && i.type === type && i.inspected_at && active(i as Tagged));
  if (!inspection) return;

  const standard = new Set(PHOTO_TYPES_BY_INSPECTION[type].map(p => p.key));
  const photos = (job.photos ?? []).filter(p => active(p) && p.job_id === job.id &&
    (p.inspection_id === inspection.id || (!p.inspection_id && !!current && p.run_id === current)) &&
    !p.damage_item_id && p.url?.trim() && (standard.has(p.type) || p.type === type + "_other"));
  const damages = (job.damage_items ?? []).filter(d => d.inspection_id === inspection.id &&
    !(d as Tagged).archived_at);
  return { inspection, photos, damages, keys: new Set(photos.map(p => p.type)) };
}

export function prefillCorrection(prev: InspectionFormState, saved: ReturnType<typeof correctionEvidence>) {
  if (!saved) return prev;
  const i = saved.inspection;
  const fields: Partial<InspectionFormState> = {
    odometer: i.odometer?.toString(),
    fuelLevel: i.fuel_level_percent == null ? "" : FUEL_PERCENT_TO_LABEL[i.fuel_level_percent],
    customerName: i.customer_name ?? "", notes: i.notes ?? "",
    damageDeclaration: !saved.damages.length && i.damage_declaration === "none_found" ? "none_found" : "",
  };
  if (i.type === "pickup") Object.assign(fields, {
    vehicleCondition: i.vehicle_condition, lightCondition: i.light_condition,
    oilLevel: i.oil_level_status, waterLevel: i.water_level_status, handbook: i.handbook,
    serviceBook: i.service_book, mot: i.mot, v5: i.v5, parcelShelf: i.parcel_shelf,
    spareWheel: i.spare_wheel_status, toolKit: i.tool_kit, tyreInflationKit: i.tyre_inflation_kit,
    lockingWheelNut: i.locking_wheel_nut, satNavWorking: i.sat_nav_working,
    alloysOrTrims: i.alloys_or_trims, alloysDamaged: i.alloys_damaged,
    wheelTrimsDamaged: i.wheel_trims_damaged, numberOfKeys: i.number_of_keys,
    evChargingCables: i.ev_charging_cables, aerial: i.aerial, customerPaperwork: i.customer_paperwork,
  });
  // Keep the driver's newer draft. Saved media never enters the upload queue.
  const defaults = Object.entries(fields).filter(([key,value]) => value && !prev[key as keyof InspectionFormState]);
  return { ...prev, ...Object.fromEntries(defaults) };
}
