/** A new job exists, but a later pricing/activity/read operation failed. */
export class JobCreatedWithFollowupError extends Error {
  constructor(readonly jobId: string, readonly cause: unknown) {
    super("Job created but follow-up save failed.");
    this.name = "JobCreatedWithFollowupError";
  }
}
