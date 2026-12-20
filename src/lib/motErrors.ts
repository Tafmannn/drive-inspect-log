// Plain-English messages for MOT Compliance V2 database errors (pure; shared by every job write).
const ERROR_TEXT: Record<string, string> = {
  MOT_COMPLIANCE_BLOCKED: "MOT compliance does not allow this yet. Open the job's MOT panel to see why.",
  MOT_NOT_RESOLVABLE: "This result cannot be resolved by an admin. Expired or not-valid MOTs, reached deadlines, dangerous defects and scrapped markers cannot be overridden; stale or missing checks need a fresh vehicle check.",
  MOT_RESOLUTION_COVER_INVALID: "Enter the last date the evidence covers: from today up to four years ahead.",
  MOT_RESOLUTION_ADMIN_ONLY: "Only an admin of this organisation can resolve MOT reviews.",
  MOT_REVOKE_REASON_REQUIRED: "Enter a reason of at least 10 characters for revoking the resolution.",
  MOT_RESOLUTION_ALREADY_REVOKED: "This resolution has already been revoked.",
  JOB_ACCESS_DENIED: "You do not have access to this job's MOT information.",
  JOB_NOT_FOUND: "Job not found.",
};
const GATE_TEXT: Record<string, string> = {
  dispatch: "This job cannot be dispatched until MOT compliance is satisfied. Open the job to run a fresh vehicle check (checks count for 24 hours), then try again.",
  driver_assignment: "A driver cannot be assigned until MOT compliance is satisfied. Open the job to run a fresh vehicle check (checks count for 24 hours), then try again.",
  movement: "The vehicle cannot be moved until MOT compliance is satisfied. Contact admin.",
  changed_circumstances: "This change needs a current MOT check that covers the new details.",
};

/** Maps a database error from any job write (assignment, status, edits) to a clear message, or null. */
export function motErrorMessage(error: unknown): string | null {
  const e = (error ?? {}) as { message?: string; details?: string };
  const message = typeof e.message === "string" ? e.message : String(error ?? "");
  const code = Object.keys(ERROR_TEXT).find(k => message.includes(k));
  if (!code) return null;
  if (code === "MOT_COMPLIANCE_BLOCKED" && typeof e.details === "string") {
    try {
      const gate = (JSON.parse(e.details) as { gate?: string }).gate;
      if (gate && GATE_TEXT[gate]) return GATE_TEXT[gate];
    } catch { /* fall through to the generic text */ }
  }
  return ERROR_TEXT[code];
}


/** Re-throws a database error as an Error with an MOT message when it is an MOT refusal. */
export function withMotMessage(error: unknown): unknown {
  const message = motErrorMessage(error);
  return message ? Object.assign(new Error(message), { code: "MOT_COMPLIANCE", cause: error }) : error;
}
