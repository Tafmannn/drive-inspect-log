/**
 * The database answers "no such row" for a job that is gone or not yours (or an id that
 * isn't one). Any other failure, a dropped connection included, says nothing about the job.
 */
export function isJobGone(error: unknown): boolean {
  return ["PGRST116", "22P02"].includes((error as { code?: string } | null)?.code ?? "");
}
