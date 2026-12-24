/**
 * Damage an admin adds after a collection or delivery was submitted, e.g. from
 * photos the driver sent in later. Saved exactly like the driver's own damage:
 * a damage record on that inspection with its close-up photos linked to it.
 */
import { supabase } from "@/integrations/supabase/client";
import { insertPhoto, logJobActivity } from "@/lib/api";
import { getOrgId } from "@/lib/orgHelper";
import { storageService } from "@/lib/storage";
import { buildDamagePayloadItem, damageLabelWithSide, withLegacyFields } from "@/features/damage/damageModel";
import type { DamageItemDraft, Inspection, InspectionType, Photo } from "@/lib/types";

type JobInspection = Pick<Inspection, "id" | "type"> & { run_id?: string | null; org_id?: string | null };

export interface DamageStage {
  type: InspectionType;
  label: "Collection" | "Delivery";
  inspection: JobInspection;
}

/** Stages already submitted; before that, the driver adds damage in the inspection. */
export function submittedStages(job: { inspections?: JobInspection[] | null }): DamageStage[] {
  return (["pickup", "delivery"] as const).flatMap((type) => {
    const inspection = job.inspections?.find((i) => i.type === type);
    return inspection ? [{ type, label: type === "pickup" ? "Collection" as const : "Delivery" as const, inspection }] : [];
  });
}

export interface AddedPhoto { id: string; file: File }

/**
 * Safe to retry with the same ids: `damageId` fixes the damage row and each
 * photo id fixes its storage path, so nothing is duplicated.
 */
export async function addDamage(
  jobId: string, stage: DamageStage, draft: DamageItemDraft, photos: AddedPhoto[], damageId: string,
): Promise<void> {
  const { inspection } = stage;
  const runId = inspection.run_id ?? null;
  const located = !!draft.panelId;

  // Files first: a lost connection here leaves no half-saved damage on the job.
  const stored = [];
  for (const p of photos) {
    stored.push(await storageService.uploadImage(p.file, `jobs/${jobId}/${stage.type}/damage_close_up/admin_${p.id}`));
  }

  // No spot was tapped on a diagram, so there is no position to record.
  const row = { ...buildDamagePayloadItem(withLegacyFields(draft)), x: null, y: null } as Record<string, unknown>;
  for (const key of ["area", "location", "item"]) row[key] ||= null;
  delete row.photo_url; // set by the database when the photo is linked
  const { error } = await supabase.from("damage_items").upsert(
    { ...row, id: damageId, inspection_id: inspection.id, org_id: inspection.org_id ?? await getOrgId(), run_id: runId } as never,
    { onConflict: "id" },
  );
  if (error) throw error;

  for (const s of stored) {
    await insertPhoto({
      job_id: jobId,
      inspection_id: inspection.id,
      run_id: runId,
      damage_item_id: damageId,
      type: "damage_close_up",
      url: s.url,
      thumbnail_url: s.thumbnailUrl ?? null,
      backend: s.backend,
      backend_ref: s.backendRef ?? null,
      label: null, // same as a driver's damage photo
    } as Omit<Photo, "id" | "created_at">);
  }

  // The inspection may say "no damage found"; the reports must now agree.
  const { error: flagError } = await supabase.from("inspections")
    .update({ has_damage: true, damage_declaration: "recorded" } as never).eq("id", inspection.id);
  if (flagError) throw flagError;

  // Everything is saved by now; a failed history note must not look like a failure.
  await logJobActivity(jobId, "damage_added_by_admin", undefined, undefined,
    `${stage.label} damage added after submission: ${located ? damageLabelWithSide(draft) : "location not given"} (${photos.length} photo${photos.length === 1 ? "" : "s"})`,
  ).catch(() => {});
}
