// Turns raw technical error text (database, network, runtime) into a clear,
// accurate message a driver or admin can act on. Pure. Messages the app wrote on
// purpose pass through unchanged. Wording must never claim an outcome we do not
// know (e.g. "nothing was saved"): it only describes what failed.
// See docs/visual-refinement/NOTIFICATION_STANDARD.md.

export const CONNECTION_MESSAGE = "Connection interrupted. Check your signal and try again.";
export const PERMISSION_MESSAGE = "You don't have permission to do that. Ask an administrator if you need access.";
export const SESSION_MESSAGE = "Your session has expired. Sign in again to continue.";
export const SERVER_MESSAGE = "The server couldn't complete this request. Try again, and contact an administrator if it keeps happening.";

const NETWORK = /failed to fetch|networkerror|network request failed|\bload failed|err_network|err_internet|fetch failed|net::|timed? ?out|timeout/i;
const SESSION = /jwt expired|invalid jwt|refresh token|not authenticated|auth session missing|session.*expired/i;
const PERMISSION = /row[- ]level security|permission denied|not authori[sz]ed|insufficient privilege|42501/i;
const TECHNICAL = new RegExp(
  [
    "violates", "duplicate key", "pgrst\\d*", "\\bpgrst", "syntax error", "null value in column",
    "foreign key", "relation \"", "column \"", "function .*\\(.*\\) does not exist", "\\b[0-9]{2}[0-9A-Z]{3}\\b:",
    "typeerror", "referenceerror", "cannot read propert", "undefined is not", "is not a function",
    "unexpected token", "json", "\\bat [\\w.$<>]+ \\(", "status code \\d{3}", "internal server error",
    "edge function returned", "[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}",
  ].join("|"),
  "i",
);

export type UserFacingErrorKind = "connection" | "session" | "permission" | "server" | "passthrough";

export function classifyErrorText(text: string): UserFacingErrorKind {
  if (NETWORK.test(text)) return "connection";
  if (SESSION.test(text)) return "session";
  if (PERMISSION.test(text)) return "permission";
  if (TECHNICAL.test(text) || text.length > 240) return "server";
  return "passthrough";
}

/** The message to show for a raw error string (or Error). Empty input → fallback. */
export function toUserMessage(input: unknown, fallback = SERVER_MESSAGE): string {
  const text = (input instanceof Error ? input.message : typeof input === "string" ? input : "").trim();
  if (!text) return fallback;
  switch (classifyErrorText(text)) {
    case "connection": return CONNECTION_MESSAGE;
    case "session": return SESSION_MESSAGE;
    case "permission": return PERMISSION_MESSAGE;
    case "server": return SERVER_MESSAGE;
    default: return text;
  }
}

const FRIENDLY: Record<Exclude<UserFacingErrorKind, "passthrough">, string> = {
  connection: CONNECTION_MESSAGE,
  session: SESSION_MESSAGE,
  permission: PERMISSION_MESSAGE,
  server: SERVER_MESSAGE,
};

/**
 * For composed messages ("<raw error> — your photos are saved. Open Pending
 * Uploads…"): replaces only the technical sentences/clauses and keeps the
 * app-written guidance around them. Returns the input unchanged when nothing
 * technical is found.
 */
export function sanitizeErrorText(text: string): string {
  const segments = text.split(/(?<=[.!?])\s+|\s+[—–]\s+/).filter((s) => s.trim() !== "");
  let changed = false;
  const used = new Set<string>();
  const out: string[] = [];
  for (const segment of segments) {
    const kind = classifyErrorText(segment);
    if (kind === "passthrough") {
      out.push(changed && out.length ? segment.charAt(0).toUpperCase() + segment.slice(1) : segment);
      continue;
    }
    changed = true;
    const friendly = FRIENDLY[kind];
    if (!used.has(friendly)) { used.add(friendly); out.push(friendly); }
  }
  return changed ? out.join(" ") : text;
}
