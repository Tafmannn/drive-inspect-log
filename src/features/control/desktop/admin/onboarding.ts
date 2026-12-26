/** What each driver onboarding form needs, most urgent first. Pure rules over the saved forms. */
import type { OnboardingRecord, OnboardingStatus } from "@/lib/onboardingApi";
import { countWord, plural } from "../planTime";
import { inSentence } from "../jobs/jobLines";
import type { OrgFact, Tone } from "../platform/orgHealth";
import { dayText, listText } from "../platform/when";

export type PhotoKey = "headshot" | "licence_front" | "licence_back";
export interface Photo { key: PhotoKey; label: string; url: string | null; needed: boolean }
export interface FormLine {
  id: string;
  record: OnboardingRecord;
  name: string;
  status: OnboardingStatus;
  statusText: string;
  statusTone: Tone;
  /** What an admin has to do, or null when it is finished with. */
  need: { text: string; headline: string; tone: "danger" | "warning" } | null;
  photos: Photo[];
  /** Needed photos that aren't there. */
  missing: Photo[];
  photoText: string;
  facts: OrgFact[];
  /** What the decision changes for this driver. */
  waiting: string;
}

export const STATUS: Record<OnboardingStatus, { text: string; tone: Tone }> = {
  pending_review: { text: "Ready to check", tone: "warning" }, draft: { text: "Not finished", tone: "muted" },
  approved: { text: "Approved", tone: "success" }, rejected: { text: "Turned down", tone: "danger" },
};
/** The app only lets a form be changed until it has been decided. */
export const canEditForm = (status: OnboardingStatus) => status === "draft" || status === "pending_review";

const lower = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);
export const missingText = (missing: Photo[]) => listText(missing.map((p) => lower(p.label)));

/** `emails` is everyone who already has an account, or null when that isn't known. */
export function assessForm(r: OnboardingRecord, today: string, emails: ReadonlySet<string> | null = null): FormLine {
  const photos: Photo[] = [
    { key: "headshot", label: "Photo of them", url: r.headshot_url, needed: true },
    { key: "licence_front", label: "Licence front", url: r.licence_front_url, needed: true },
    { key: "licence_back", label: "Licence back", url: r.licence_back_url, needed: false },
  ];
  const missing = photos.filter((p) => p.needed && !p.url);
  const added = photos.filter((p) => p.url).length;
  const facts: OrgFact[] = [];
  const open = canEditForm(r.status);

  if (missing.length) facts.push({ tone: open ? "alert" : "none", text: `Missing: ${missingText(missing)}` });
  else facts.push({ tone: "ok", text: "The photos you need are there" });
  const ends = r.licence_expiry?.slice(0, 10);
  if (!ends) facts.push({ tone: open ? "alert" : "none", text: "No licence end date on the form" });
  else facts.push(ends < today ? { tone: "alert", text: `The licence on the form ended ${on(ends, today)}` } : { tone: "ok", text: `Licence runs to ${dayText(ends, today)}` });
  if (r.reviewed_at && !open) facts.push({ tone: "none", text: `${STATUS[r.status].text} ${on(r.reviewed_at, today)}` });
  const email = r.email?.trim();
  const account = r.linked_user_id ? true : emails ? !!email && emails.has(email) : null;
  if (account === false) {
    if (!email) facts.push({ tone: "none", text: "No email on the form, so it isn't matched to a user" });
    else facts.push({ tone: "none", text: "No user has this email yet, so they can't sign in" });
  }

  return {
    id: r.id, record: r, name: r.full_name?.trim() || r.display_name?.trim() || "No name yet", status: r.status, statusText: STATUS[r.status].text, statusTone: STATUS[r.status].tone,
    need: r.status === "pending_review"
      ? { text: missing.length ? `Check it, ${plural(missing.length, "photo")} missing` : "Check and approve", headline: "Ready for you to check", tone: "warning" }
      : r.status === "draft"
        ? missing.length
          ? { text: `Add ${missingText(missing)}`, headline: `${countWord(missing.length, true)} ${missing.length === 1 ? "photo" : "photos"} still to add`, tone: "warning" }
          : { text: "Send it for checking", headline: "Not sent for checking yet", tone: "warning" }
        : null,
    waiting: account ? "The app keeps this driver at a waiting screen until you decide."
      : account === false ? "Approving doesn't give them an account. Add them as a user when they're ready to start."
        : "If they can already sign in, the app keeps them at a waiting screen until you decide.",
    photos, missing, photoText: added === photos.length ? "All added" : `${added} of ${photos.length}`, facts,
  };
}
const on = (day: string, today: string) => `on ${inSentence(dayText(day, today))}`.replace(/^on (?=today|tomorrow|yesterday)/, "");

const ORDER: OnboardingStatus[] = ["pending_review", "draft", "rejected", "approved"];
/** Ones to check first, oldest at the top, then the unfinished ones, then what has been decided, newest first. */
export const byStage = (a: FormLine, b: FormLine) =>
  ORDER.indexOf(a.status) - ORDER.indexOf(b.status)
  || (canEditForm(a.status) ? a.record.created_at.localeCompare(b.record.created_at) : (b.record.reviewed_at ?? b.record.created_at).localeCompare(a.record.reviewed_at ?? a.record.created_at));

export const STAGES: readonly (readonly [string, string])[] = [["", "Every form"], ...ORDER.map((s) => [s, STATUS[s].text] as const)];

export function findForms(lines: FormLine[], { stage, search }: { stage: string; search: string }): FormLine[] {
  const words = search.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return lines.filter((l) => (!stage || l.status === stage) && words.every((w) => `${l.name} ${l.record.display_name ?? ""} ${l.record.email ?? ""} ${l.record.phone ?? ""}`.toLowerCase().includes(w)));
}

export function formsHeadline(lines: FormLine[]): { title: string; detail: string } {
  const ready = lines.filter((l) => l.status === "pending_review");
  const drafts = lines.filter((l) => l.status === "draft").length;
  const unfinished = drafts ? `${countWord(drafts, true)} ${drafts === 1 ? "form is" : "forms are"} not finished yet.` : "";
  if (ready.length) return {
    title: `${countWord(ready.length, true)} ${ready.length === 1 ? "driver is" : "drivers are"} waiting for you to check.`,
    detail: [ready.length === 1 ? `It's ${ready[0].name}.` : `Start with ${ready[0].name}, whose form is the oldest.`, unfinished].filter(Boolean).join(" "),
  };
  if (drafts) return { title: "Nobody is waiting for you to check.", detail: unfinished };
  return { title: lines.length ? "Nobody is waiting for you to check." : "No driver onboarding yet.", detail: lines.length ? "Every form has been decided." : "Start a form for a new driver to keep their licence and photos together." };
}
