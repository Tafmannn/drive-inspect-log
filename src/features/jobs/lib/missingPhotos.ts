/**
 * Standard inspection photos an admin can add after submission, e.g. when the
 * driver's phone lost one. Only for legs already submitted: before that, the
 * driver adds it in the inspection itself.
 */
import { insertPhoto, logJobActivity } from "@/lib/api";
import { prepareCapturedPhoto } from "@/lib/capturedPhoto";
import { storageService } from "@/lib/storage";
import { PHOTO_TYPES_BY_INSPECTION } from "@/features/inspection/inspectionFormConfig";
import type { Inspection, InspectionType, Photo } from "@/lib/types";

type JobInspection = Pick<Inspection, "id" | "type"> & { run_id?: string | null };

export interface MissingPhoto {
  key: string;
  /** e.g. "Driver Side" */
  label: string;
  stage: InspectionType;
  stageLabel: string;
  inspectionId: string;
  runId: string | null;
}

export function findMissingPhotos(job: {
  inspections?: JobInspection[] | null;
  photos?: Pick<Photo, "type" | "url">[] | null;
}): MissingPhoto[] {
  const have = new Set((job.photos ?? []).filter((p) => p.url?.trim()).map((p) => p.type as string));
  return (["pickup", "delivery"] as const).flatMap((stage) => {
    const inspection = job.inspections?.find((i) => i.type === stage);
    if (!inspection) return [];
    return PHOTO_TYPES_BY_INSPECTION[stage]
      .filter((p) => !have.has(p.key))
      .map((p) => ({
        ...p,
        stage,
        stageLabel: stage === "pickup" ? "Collection" : "Delivery",
        inspectionId: inspection.id,
        runId: inspection.run_id ?? null,
      }));
  });
}

const DISPLAYABLE = new Set(["image/jpeg", "image/png", "image/webp"]);

/** Shrink to upload size; reject files a browser or the POD could not show. */
export async function prepareAddedPhoto(file: File): Promise<File> {
  const prepared = await prepareCapturedPhoto(file);
  if (!prepared.size || !DISPLAYABLE.has(prepared.type)) {
    throw new Error("That file can't be used. Choose a JPG or PNG photo.");
  }
  return prepared;
}

/**
 * `uploadId` must stay the same when the same photo is retried: it fixes the
 * storage path, and the photo row is unique on it, so a retry can't duplicate.
 */
export async function addMissingPhoto(
  jobId: string,
  missing: MissingPhoto,
  file: File,
  uploadId: string,
): Promise<void> {
  const stored = await storageService.uploadImage(file, `jobs/${jobId}/${missing.stage}/${missing.key}/admin_${uploadId}`);
  await insertPhoto({
    job_id: jobId,
    inspection_id: missing.inspectionId,
    run_id: missing.runId,
    type: missing.key as Photo["type"],
    url: stored.url,
    thumbnail_url: stored.thumbnailUrl ?? null,
    backend: stored.backend,
    backend_ref: stored.backendRef ?? null,
    // No label: standard photos are named from their type everywhere.
    label: null,
  } as Parameters<typeof insertPhoto>[0]);
  // The photo is saved by now; a failed history note must not look like a failure.
  await logJobActivity(jobId, "photo_added_by_admin", undefined, undefined,
    `${missing.stageLabel} photo added after submission: ${missing.label}`).catch(() => {});
}
