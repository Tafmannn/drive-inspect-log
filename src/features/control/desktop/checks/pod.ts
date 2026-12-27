/**
 * What stands between each delivered job and closing it. Pure rules; which
 * jobs are here, and what counts as evidence, comes from the closure rules the
 * phone page uses.
 */
import { isReadyForClosure, type ClosureReviewData, type ClosureReviewRow, type ClosureStatusFilter } from "../../hooks/useClosureReview";
import { ukToday } from "@/lib/collectionDate";
import { age, inSentence } from "../jobs/jobLines";
import { countWord, plural } from "../planTime";
import type { OrgFact, Tone } from "../platform/orgHealth";
import { dayText } from "../platform/when";

export type PodKind = "inspection" | "signature" | "unknown" | "collection" | "ready" | "closed";
export interface PodLine {
  id: string;
  row: ClosureReviewRow;
  kind: PodKind;
  tone: Tone;
  /** What to do, for the list. */
  title: string;
  sub: string;
  headline: string;
  facts: OrgFact[];
  /** What closing it now would leave out. Null when everything is on file. */
  lacking: string | null;
}

export const POD_CHOICES: (readonly [ClosureStatusFilter, string])[] = [
  ["all", "Waiting for review"], ["ready", "Ready to close"], ["missing_signatures", "Missing a signature"], ["missing_delivery_inspection", "No delivery inspection"],
  ["pod_ready", "POD is ready"], ["delivery_complete", "Delivered, POD not ready"], ["recently_completed", "Closed in the last 7 days"],
];

function reviewKind(row: ClosureReviewRow, signaturesUnknown: boolean, missingSignatures: number): PodKind {
  if (row.band === "recently_completed") return "closed";
  if (row.missingDeliveryInspection) return "inspection";
  if (signaturesUnknown) return "unknown";
  if (missingSignatures) return "signature";
  if (row.missingPickupInspection) return "collection";
  return "ready";
}

export function podLine(row: ClosureReviewRow, today: string, nowMs: number, signaturesUnknown = false): PodLine {
  const reg = row.vehicle_reg;
  const closed = row.band === "recently_completed";
  const noDelivery = row.missingDeliveryInspection;
  const unsigned = [!row.hasCustomerSignature && "customer", !row.hasDriverSignature && "driver"].filter((v): v is string => !!v);
  const nobody = unsigned.length === 2;
  const signature = nobody ? "Nobody has signed" : `The ${unsigned[0]} hasn't signed`;
  const kind = reviewKind(row, signaturesUnknown, unsigned.length);
  const facts: PodLine["facts"] = [
    { tone: row.missingPickupInspection ? "alert" : "ok", text: `The collection inspection is ${row.missingPickupInspection ? "missing" : "in"}` },
    { tone: noDelivery ? "alert" : "ok", text: `The delivery inspection is ${noDelivery ? "missing" : "in"}` },
  ];
  if (signaturesUnknown) facts.push({ tone: "none", text: "Signatures couldn't be checked" });
  else if (!noDelivery) {
    if (nobody) facts.push({ tone: "alert", text: "Nobody has signed at delivery" });
    else for (const who of ["driver", "customer"]) {
      const signed = !unsigned.includes(who);
      facts.push({ tone: signed ? "ok" : "alert", text: signed ? `The ${who} has signed` : `The ${who} hasn't signed at delivery` });
    }
  }
  const finished = row.completed_at ? inSentence(dayText(ukToday(new Date(row.completed_at)), today)) : "";
  const waiting = `Waiting ${age(row.updated_at, nowMs)}`;
  if (!closed) facts.push({ tone: row.isStale ? "alert" : "none", text: `${waiting} for the office` });
  const lacks = [row.missingPickupInspection && "a collection inspection", noDelivery && "a delivery inspection", !noDelivery && !signaturesUnknown && unsigned.length > 0 && (nobody ? "both signatures" : `the ${unsigned[0]}'s signature`)].filter((v): v is string => !!v);
  const lacking = lacks.length ? lacks.join(" and ") : null;
  const base = { id: row.id, row, kind, facts, lacking };
  switch (kind) {
    case "closed": return { ...base, tone: lacking ? "warning" : "muted", title: lacking ? "Closed, evidence missing" : "Closed", sub: finished ? finished.replace(/^./, (c) => c.toUpperCase()) : "", headline: lacking ? `${reg} is closed without ${lacking}` : `${reg} is closed` };
    case "inspection": return { ...base, tone: "danger", title: "Get the delivery inspection", sub: waiting, headline: `${reg} has no delivery inspection` };
    case "signature": return { ...base, tone: "danger", title: "Get a signature", sub: signature, headline: nobody ? `Nobody has signed for ${reg}` : `${signature} for ${reg}` };
    case "unknown": return { ...base, tone: "warning", title: "Review the POD", sub: "Signatures not checked", headline: `${reg} is delivered and waiting for review` };
    case "collection": return { ...base, tone: "warning", title: "Check collection evidence", sub: waiting, headline: `${reg} has no collection inspection` };
    default: return { ...base, tone: "success", title: "Review and close it", sub: waiting, headline: `${reg} has everything it needs` };
  }
}

const RANK: Record<PodKind, number> = { inspection: 0, collection: 1, signature: 1, unknown: 2, ready: 3, closed: 4 };
/** Missing evidence first, then whichever has waited longest. Closed jobs keep their order: the latest first. */
export const byPodNeed = (a: PodLine, b: PodLine) => RANK[a.kind] - RANK[b.kind] || (a.kind === "closed" ? 0 : a.row.updated_at.localeCompare(b.row.updated_at));

export function podHeadline(data: ClosureReviewData): { title: string; detail: string } {
  const all = data.queue;
  if (!all.length) return { title: "Every delivered job has been reviewed.", detail: "New ones show here as soon as a delivery is recorded." };
  const title = `${countWord(all.length, true)} ${all.length === 1 ? "delivered job is" : "delivered jobs are"} waiting for your review.`;
  const ready = all.filter(isReadyForClosure).length;
  const short = all.length - ready;
  if (data.signaturesUnknown) return { title, detail: "Signatures couldn't be checked, so look at each POD before closing it." };
  if (!short) return { title, detail: all.length === 1 ? "It has its delivery inspection and both signatures." : "They all have a delivery inspection and both signatures." };
  if (!ready) return { title, detail: all.length === 1 ? "It is missing evidence, so start there." : "They are all missing evidence. The longest wait is first." };
  return { title, detail: `${plural(short, "is", "are")} missing evidence and ${ready} can be closed.` };
}
