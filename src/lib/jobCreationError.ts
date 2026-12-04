/** A new job exists, but a later pricing/activity/read operation failed. */
export class JobCreatedWithFollowupError extends Error {
  constructor(readonly jobId: string, readonly cause: unknown) {
    super("Job created but follow-up save failed.");
    this.name = "JobCreatedWithFollowupError";
  }

  get causeMessage(): string {
    const cause = this.cause;
    if (typeof cause === "string") return cause;
    if (cause instanceof Error) return cause.message;
    if (cause && typeof cause === "object" && "message" in cause && typeof cause.message === "string") return cause.message;
    return this.message;
  }
}
