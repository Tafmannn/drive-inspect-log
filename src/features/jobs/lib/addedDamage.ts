/**
 * Damage an admin adds after a collection or delivery was submitted, e.g. from
 * photos the driver sent in later. Saved exactly like the driver's own damage:
 * a damage record on that inspection with its close-up photos linked to it.
 */
import { supabase } from "@/integrations/supabase/client";
import { insertPhoto, logJobActivity } from "@/lib/api";
import { getOrgId } from "@/lib/orgHelper";
import { storageService } from "@/lib/storage";
import { buildDamagePayloadItem, damageLabelWithSide, savedDamageLabel, withLegacyFields } from "@/features/damage/damageModel";
import type { DamageItem, DamageItemDraft, Inspection, InspectionType, Photo } from "@/lib/types";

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

/** Safe to retry with the same draft: its ids fix the damage row and photo paths, so nothing is duplicated. */
export async function addDamage(jobId: string, stage: DamageStage, draft: DamageItemDraft): Promise<void> {
  const { inspection } = stage;
  const runId = inspection.run_id ?? null;
  const photos = draft.photos ?? [];

  // Files first: a lost connection here leaves no half-saved damage on the job.
  const stored = [];
  for (const p of photos) {
    stored.push(await storageService.uploadImage(p.file, `jobs/${jobId}/${stage.type}/damage_close_up/admin_${p.id}`));
  }

  const row = buildDamagePayloadItem(withLegacyFields(draft));
  delete row.photo_url; // set by the database when the photo is linked
  const { error } = await supabase.from("damage_items").upsert(
    { ...row, id: draft.tempId, inspection_id: inspection.id, org_id: inspection.org_id ?? await getOrgId(), run_id: runId } as never,
    { onConflict: "id" },
  );
  if (error) throw error;

  for (const s of stored) {
    await insertPhoto({
      job_id: jobId,
      inspection_id: inspection.id,
      run_id: runId,
      damage_item_id: draft.tempId,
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
    `${stage.label} damage added after submission: ${damageLabelWithSide(draft)} (${photos.length} photo${photos.length === 1 ? "" : "s"})`,
  ).catch(() => {});
}

/**
 * Take a damage recorded by mistake off the job. Hidden, not deleted, so it can
 * be brought back. The damage itself goes last: until everything else has
 * worked it stays listed, so removing it can simply be tried again.
 */
export async function removeDamage(jobId: string, stage: DamageStage, item: DamageItem): Promise<void> {
  const archived = { archived_at: new Date().toISOString() } as never;
  const photos = await supabase.from("photos").update(archived).eq("damage_item_id", item.id).is("archived_at", null).select("id");
  if (photos.error) throw photos.error;

  const others = await supabase.from("damage_items").select("id")
    .eq("inspection_id", stage.inspection.id).is("archived_at", null).neq("id", item.id).limit(1);
  if (others.error) throw others.error;
  if (!others.data.length) {
    // Back to "not stated": only the driver can say they checked and found none.
    const { error } = await supabase.from("inspections")
      .update({ has_damage: false, damage_declaration: null } as never).eq("id", stage.inspection.id);
    if (error) throw error;
  }

  const removed = await supabase.from("damage_items").update(archived).eq("id", item.id).select("id");
  if (removed.error) throw removed.error;
  if (!removed.data.length) throw new Error("Damage was not removed");

  await logJobActivity(jobId, "damage_removed_by_admin", undefined, undefined,
    `${stage.label} damage removed: ${savedDamageLabel(item).label} (${photos.data.length} photo${photos.data.length === 1 ? "" : "s"})`,
  ).catch(() => {});
}
