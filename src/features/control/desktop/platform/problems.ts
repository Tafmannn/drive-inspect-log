/**
 * Turns the app's own error records into problems a person can read. Repeats
 * are grouped, and each one says whether anyone is affected. Pure rules.
 *
 * Every line here describes what the code that writes the record really does.
 * A record with no entry keeps its own name and says nothing it can't back up.
 */
import { isStaleAssetError } from "@/lib/staleAssets";
import { deviceLine } from "@/lib/deviceInfo";
import { isGenuineUploadFailure } from "@/features/attention/engine/exceptionEngine";
import { ukToday } from "@/lib/collectionDate";
import { age } from "../jobs/jobLines";

export interface LogRow {
  id: string;
  event: string;
  severity: string;
  message: string | null;
  created_at: string;
  job_id: string | null;
  user_id: string | null;
  context: unknown;
}

/** open: may need a person. handled: the app dealt with it. none: nobody was affected. */
export type Effect = "open" | "handled" | "none";
export interface ProblemKind { id: string; title: string; effect: Effect; now?: string; means?: string; next?: string }

const NONE = (id: string, title: string, means: string): ProblemKind => ({ id, title, effect: "none", now: "No effect", means });
const OPEN = (id: string, title: string, means?: string, next?: string): ProblemKind => ({ id, title, effect: "open", means, next });
const HANDLED = (id: string, title: string, now: string, means: string): ProblemKind => ({ id, title, effect: "handled", now, means });

const RETRY = "Ask the driver to open the app with signal and check Pending uploads.";

const KINDS: Record<string, ProblemKind> = {
  gcs_fallback_to_internal: HANDLED("gcs_fallback_to_internal", "Photo saved in the backup store", "Saved another way", "Google Cloud didn't take a photo, so the app saved it in its own storage instead."),
  pending_upload_uploading_rearmed: HANDLED("pending_upload_uploading_rearmed", "Interrupted photo upload picked up again", "Back in the queue", "The app closed during an upload. The photos went back in the phone's queue to be sent again."),
  pending_upload_staged_purged: OPEN("pending_upload_staged_purged", "Unsent photos cleared from a phone", "Photos taken for an inspection that was never submitted were removed from the phone after waiting too long."),
  pending_upload_retry_failed: OPEN("pending_upload_retry_failed", "Waiting photos couldn't be sent", "A phone tried to send its waiting photos and stopped with an error.", RETRY),
  submit_queue_submitting_rearmed: OPEN("submit_queue_submitting_rearmed", "Inspection interrupted while sending", "The app closed while an inspection was being sent. It is kept on the phone and can be sent again.", RETRY),
  submit_queue_drain_failed: OPEN("submit_queue_drain_failed", "Inspection couldn't be sent", "It is kept on the phone. A lost connection is tried again by itself, but anything else waits for the driver.", RETRY),
  submit_queue_promoted_zero_evidence: OPEN("submit_queue_promoted_zero_evidence", "Inspection arrived without photos", "The inspection was saved but no photos came with it.", "Open the job and check its photos."),
  inspection_submit_storage_failure: OPEN("inspection_submit_storage_failure", "Inspection not sent, photos couldn't be saved", "The phone couldn't store the photos, so the inspection was not submitted.", "Ask the driver what the app told them, then to try again."),
  linkage_promote_mismatch: OPEN("linkage_promote_mismatch", "Photo count didn't match the inspection", "The inspection was submitted, but fewer photos were queued with it than were taken.", "Open the job and check its photos."),
  signature_resolve_failed: OPEN("signature_resolve_failed", "Signature couldn't be loaded for a POD", "The POD was being made and one of its signature pictures couldn't be found.", "Open the job and check the signatures before sending the POD."),
  photo_insert_run_missing: OPEN("photo_insert_run_missing", "Photo couldn't be matched to its inspection", "The job had no current inspection to attach the photo to, so it was not saved against the job."),
  photo_insert_run_lookup_failed: OPEN("photo_insert_run_lookup_failed", "Photo couldn't be matched to its inspection", "The job's current inspection couldn't be read, so the photo was not saved against the job yet."),
  photo_insert_run_mismatch: OPEN("photo_insert_run_mismatch", "Photo saved against a different inspection", "The photo was saved, but not against the inspection it was taken for.", "Open the job and check its photos."),
  job_save_failed: OPEN("job_save_failed", "A job couldn't be saved", "Someone pressed save and it failed. The app kept what they had typed and told them to try again."),
  job_post_create_failed: OPEN("job_post_create_failed", "New job saved, but not everything with it", "The job exists. A step after it, such as its price, failed.", "Open the job and check its price and details."),
  job_client_link_failed: OPEN("job_client_link_failed", "Job saved without its client", "The job was saved, but linking it to the chosen client failed.", "Open the job, choose the client again and save."),
  in_app_camera_unavailable: OPEN("in_app_camera_unavailable", "Camera didn't open", "The phone refused the camera or another app was using it.", "Ask the driver to allow the camera for Axentra in their browser settings."),
  in_app_camera_capture_failed: OPEN("in_app_camera_capture_failed", "Camera opened but the photo failed"),
  job_detail_photo_failed: OPEN("job_detail_photo_failed", "Photo didn't load on a job page"),
  job_detail_photo_exception: OPEN("job_detail_photo_exception", "Photo didn't load on a job page"),
  blocked_status_transition: NONE("blocked_status_transition", "Status change refused", "Someone tried to move a job to a status out of order, and the app stopped it."),
  blocked_inspection_resubmit: NONE("blocked_inspection_resubmit", "Second copy of an inspection refused", "The same inspection was sent twice, and the app kept only the first."),
  duplicate_job_skipped: NONE("duplicate_job_skipped", "Duplicate import row skipped", "The job was already in the app, so it was not added again."),
};

/** Why a phone could not store photos. The app stops the inspection being sent until this clears. */
const STORAGE: Record<string, [means: string, next?: string]> = {
  quota_exceeded: ["The phone was full.", "Ask the driver to free up space on the phone."],
  private_mode: ["The app was open in a private tab, which can't store photos.", "Ask the driver to open Axentra in a normal tab."],
  blocked: ["The browser's settings stop the app storing photos.", "Ask the driver to allow cookies and website data for Axentra."],
  unsupported: ["That browser can't store photos.", "Ask the driver to use Safari or Chrome, not a browser inside another app."],
  transient: ["The phone had a brief fault storing photos."],
};

const ADD_ON = /window\.ethereum|__firefox__|DarkReader|(chrome|moz|safari-web)-extension/i;
const textOf = (context: unknown, key: string): string | null => {
  const value = (context as Record<string, unknown> | null)?.[key];
  return typeof value === "string" && value ? value : null;
};
const spoken = (event: string) => {
  const text = event.replace(/_/g, " ").trim();
  return text.charAt(0).toUpperCase() + text.slice(1);
};

export function problemKind(row: LogRow): ProblemKind {
  const message = row.message ?? "";
  if (row.event === "uncaught_error" || row.event === "unhandled_promise_rejection" || row.event === "error_boundary_caught") {
    if (isStaleAssetError(message)) {
      return HANDLED("old-version", "App updated while someone had it open", "Fixed by reopening", "Their screen belonged to the version before, so it couldn't load the next page. The app updates itself, or asks them to press Update.");
    }
    if (/ResizeObserver loop/i.test(message)) return NONE("layout-notice", "Browser layout notice", "The browser finished drawing a page a moment late. Nobody sees this and nothing is lost.");
    if (ADD_ON.test(message)) return NONE("add-on", "Error from a browser add-on", "It came from something added to that person's browser, not from Axentra.");
    if (row.event === "error_boundary_caught") return OPEN("page-crash", "A page crashed", "Someone saw the error screen instead of the page.");
    if (/^Script error\.?$/i.test(message)) return OPEN("no-details", "Error with no details", "The browser held back what went wrong, so there is nothing more to go on.");
    if (/operation was aborted|AbortError|signal is aborted/i.test(message)) return NONE("stopped", "Loading stopped part way", "A page was closed or changed before it finished loading.");
    if (/Failed to fetch|Load failed|NetworkError|network connection was lost/i.test(message)) return OPEN("connection", "Connection lost", "A device lost its connection while the app was loading or saving something.");
    if (row.event === "uncaught_error") return OPEN("page-error", "Something on a page stopped working", "The page stayed open, but part of it hit an error.");
    return OPEN("background-error", "Something failed in the background", "Something the app was loading or saving didn't finish.");
  }
  if (row.event === "storage_probe_failed") {
    const kind = textOf(row.context, "kind") ?? "unknown";
    const [means, next] = STORAGE[kind] ?? ["The phone couldn't store photos, and didn't say why."];
    return OPEN(`storage-${kind}`, "Phone couldn't store photos", `${means} An inspection can't be sent while this lasts.`, next);
  }
  if (row.event === "photo_upload_failed" || row.event === "upload_failed") {
    if (!isGenuineUploadFailure(row)) return NONE("old-photos", "Old photos cleared from a phone", "They belonged to an earlier inspection on a job that has since been restarted.");
    return OPEN("photo-upload", "Photos didn't upload", "They stay on the phone until they are sent.", RETRY);
  }
  return KINDS[row.event] ?? OPEN(row.event, spoken(row.event));
}

export interface Problem {
  key: string;
  kind: ProblemKind;
  orgId: string | null;
  times: number;
  first: string;
  last: string;
  jobIds: string[];
  userIds: string[];
  devices: string[];
  /** The records themselves, newest first, for whoever fixes it. */
  rows: LogRow[];
}

const uniq = (values: (string | null)[]) => [...new Set(values.filter((v): v is string => !!v))];
const EFFECT_ORDER: Record<Effect, number> = { open: 0, handled: 1, none: 2 };

/** One line for each kind of problem in each organisation. What may need a person comes first, newest first. */
export function groupProblems(rows: LogRow[]): Problem[] {
  const groups = new Map<string, { kind: ProblemKind; orgId: string | null; rows: LogRow[] }>();
  for (const row of rows) {
    const kind = problemKind(row);
    const orgId = textOf(row.context, "org_id");
    const key = `${kind.id}|${orgId ?? ""}`;
    const group = groups.get(key) ?? { kind, orgId, rows: [] };
    group.rows.push(row);
    groups.set(key, group);
  }
  return [...groups].map(([key, g]) => {
    const sorted = [...g.rows].sort((a, b) => b.created_at.localeCompare(a.created_at));
    return {
      key, kind: g.kind, orgId: g.orgId, times: sorted.length,
      first: sorted[sorted.length - 1].created_at, last: sorted[0].created_at,
      jobIds: uniq(sorted.map((r) => r.job_id)), userIds: uniq(sorted.map((r) => r.user_id)),
      devices: uniq(sorted.map((r) => deviceLine(r.context))).map((d) => d.replace(/ · /g, ", ")), rows: sorted,
    };
  }).sort((a, b) => EFFECT_ORDER[a.kind.effect] - EFFECT_ORDER[b.kind.effect] || b.last.localeCompare(a.last));
}

export const onDayOf = (rows: LogRow[], today: string) => rows.filter((r) => ukToday(new Date(r.created_at)) === today);

const STILL_MS = 60 * 60_000;
/** Only what the records show: that it is still happening, or how long it has been quiet. Never "fixed". */
export function nowText(p: Problem, nowMs: number): { text: string; tone: "danger" | "success" | "muted" } {
  if (p.kind.effect === "none") return { text: p.kind.now!, tone: "muted" };
  if (p.kind.effect === "handled") return { text: p.kind.now!, tone: "success" };
  if (nowMs - Date.parse(p.last) < STILL_MS) return { text: "Still happening", tone: "danger" };
  return { text: `Quiet for ${age(p.last, nowMs)}`, tone: "muted" };
}

/** What a developer needs, as plain text to copy. People and registrations are left out. */
export function technicalText(p: Problem): string {
  const newest = p.rows[0];
  return [
    `${newest.event}, ${p.times} ${p.times === 1 ? "time" : "times"}`,
    `First ${p.first}`, `Last ${p.last}`,
    ...uniq(p.rows.map((r) => r.message)).slice(0, 5).map((m) => `Message: ${m}`),
    ...uniq(p.rows.map((r) => textOf(r.context, "error"))).slice(0, 5).map((m) => `Error: ${m}`),
    ...uniq(p.rows.map((r) => textOf(r.context, "stack"))).slice(0, 1).map((m) => `Where: ${m}`),
    ...uniq(p.rows.map((r) => textOf(r.context, "app_build"))).slice(0, 5).map((m) => `Version: ${m}`),
    ...p.devices.slice(0, 5).map((d) => `Device: ${d}`),
    ...p.jobIds.slice(0, 5).map((id) => `Job record: ${id}`),
  ].join("\n");
}
