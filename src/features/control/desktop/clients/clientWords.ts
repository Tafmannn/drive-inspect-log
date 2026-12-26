/** The words the Clients pages use for rates, unlinked jobs and portal emails. */
import { formatGbp } from "@/lib/formatDisplay";
import type { ClientRateCardRow } from "@/lib/clientApi";
import type { NotificationRow } from "@/features/clients/hooks/usePortalAccess";
import type { UnlinkedJob } from "@/features/clients/hooks/useLinkJobs";
import type { UnlinkedGroup } from "@/features/clients/lib/jobClientMatch";
import { plural } from "../planTime";
import { listText } from "../platform/when";

export type Group = UnlinkedGroup<UnlinkedJob>;
/** One @ with something before it, and a dot inside what follows. The mail server decides the rest. */
export function looksLikeEmail(v: string): boolean {
  const [name, domain, ...more] = v.trim().split("@");
  return !!name && !!domain && !more.length && !/\s/.test(name + domain) && /.\../.test(domain);
}

export function suggestionRates(rates: ClientRateCardRow | null | undefined): { text: string; known: boolean } {
  if (rates === undefined) return { text: "Couldn't be checked", known: false };
  const parts = rates ? [rates.agreed_price != null && `${formatGbp(rates.agreed_price)} for every job`, rates.rate_per_mile != null && `${formatGbp(rates.rate_per_mile)} a mile`, rates.minimum_charge != null && `at least ${formatGbp(rates.minimum_charge)}`, rates.waiting_rate_per_hour != null && `${formatGbp(rates.waiting_rate_per_hour)} an hour waiting`].filter((v): v is string => !!v) : [];
  if (!parts.length) return { text: "No rates saved", known: false };
  return { text: `${listText(parts, 4)}${rates!.rate_card_active ? "" : ", switched off"}`.replace(/^./, (c) => c.toUpperCase()), known: true };
}

export const recordedAs = (g: Group) => (g.key ? g.company || g.contact || g.jobs[0]?.client_email || "Unnamed" : "No client recorded");

export function linkHeadline(unlinked: number, exact: number): { title: string; detail: string } {
  if (!unlinked) return { title: "Every job is linked to a client.", detail: "New jobs are linked when a client is chosen on them." };
  return {
    title: `${plural(unlinked, "job")} ${unlinked === 1 ? "isn't" : "aren't"} linked to a client.`,
    detail: `${exact ? `${exact === unlinked ? (exact === 1 ? "It matches" : "They all match") : `${exact} of them match${exact === 1 ? "es" : ""}`} a client exactly. ` : ""}Until a job is linked it can't be billed with that client's work or show in their portal.`,
  };
}

const SKIPPED: Record<string, string> = {
  no_portal_users: "not sent, nobody can sign in", disabled_for_client: "not sent, emails were off", superseded_by_delivery: "replaced by the delivery email", client_archived: "not sent, client archived",
  job_hidden: "not sent, job hidden", job_cancelled: "not sent, job cancelled", client_changed: "not sent, job moved to another client", job_missing: "not sent, job removed",
};
export function emailText(n: Pick<NotificationRow, "status" | "skip_reason" | "recipients">): string {
  if (n.status === "sent") return `sent to ${n.recipients.length} ${n.recipients.length === 1 ? "person" : "people"}`;
  if (n.status === "skipped") return SKIPPED[n.skip_reason ?? ""] ?? "not sent";
  return n.status === "failed" ? "failed, and will be tried again" : "waiting to go";
}
