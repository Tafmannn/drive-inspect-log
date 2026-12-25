/**
 * What each organisation needs from the owner, most urgent first, and the facts
 * behind it. Pure rules over what was loaded: a list that did not load is null,
 * and a missing list never reads as "none" or "all clear".
 */
import type { Tables } from "@/integrations/supabase/types";
import { hasBankDetails } from "@/features/invoicing/lib/bankDetails";
import { ATTENTION_THRESHOLDS } from "@/features/attention/config/thresholds";
import type { AttentionException } from "@/features/attention/types/exceptionTypes";
import { ORG_DOCUMENT_SLOTS } from "@/features/onboarding/lib/orgDocuments";
import { scoreOrg } from "@/features/onboarding/lib/completion";
import { countWord, plural } from "../planTime";
import { alertWords, isUrgent } from "./alerts";
import { dayText, listText } from "./when";

export type OrgRow = Tables<"organisations">;
/** `userId` is the sign-in id, which the change and problem records use too. */
export interface Person { userId: string | null; name: string; email: string; orgId: string | null; role: string; status: string; archived: boolean }
export interface OrgDocument { orgId: string; type: string; fileName: string; endsOn: string | null; addedAt: string }
export interface Move { orgId: string; day: string }

export interface OrgSources {
  people: Person[] | null;
  documents: OrgDocument[] | null;
  alerts: AttentionException[] | null;
  /** True when only some of the alert checks loaded. */
  someAlertsMissing?: boolean;
  moves: Move[] | null;
}

export type Tone = "danger" | "warning" | "success" | "muted";
export interface SetUpStep { label: string; missing: string[] }
export interface DocumentState { label: string; text: string; tone: Tone; fileName: string | null }
export interface Advice { title: string; reason?: string; button: string; to: string; state?: { openCreate: true } }
export interface OrgNeed {
  key: "licence-ended" | "vat-number" | "alerts" | "licence-ending" | "set-up" | "people" | "admin" | "bank";
  tone: "danger" | "warning";
  /** In the list, as something to do. */
  text: string;
  /** In the panel, as what is wrong. */
  headline: string;
  /** After "Start with Example Logistics, ". */
  because: string;
  /** What the panel adds under the heading, when there is more to say. */
  extra?: string;
  advice: Advice;
}
export interface OrgFact { tone: "ok" | "alert" | "none"; text: string }
export interface OrgLine {
  id: string;
  name: string;
  initials: string;
  org: OrgRow;
  needs: OrgNeed[];
  /** False when a list did not load, so "nothing" cannot be claimed. */
  checked: boolean;
  facts: OrgFact[];
  setUp: SetUpStep[];
  documents: DocumentState[] | null;
  users: number | null;
  /** Moves on each of the last seven days, oldest first. */
  moves: number[] | null;
}

const STEPS: { label: string; fields: string[] }[] = [
  { label: "Identity and contact", fields: ["Organisation name", "Legal name", "Company number", "Registered address", "Main contact name", "Main contact email", "Main contact phone"] },
  { label: "Branding", fields: ["Logo", "Brand colour"] },
  { label: "Plan", fields: ["Billing plan"] },
];

export function setUpSteps(org: OrgRow): SetUpStep[] {
  const missing = scoreOrg(org).missing;
  return STEPS.map((s) => ({ label: s.label, missing: s.fields.filter((f) => missing.includes(f)) }));
}
export const stepsDone = (steps: SetUpStep[]) => steps.filter((s) => !s.missing.length).length;

/** "Example Logistics" is EL, "Axentra" is AX. */
export function initials(name: string): string {
  const words = name.replace(/[^\p{L}\p{N}\s]/gu, " ").trim().split(/\s+/).filter(Boolean);
  const letters = words.length > 1 ? [...words[0]][0] + [...words[1]][0] : [...(words[0] ?? "?")].slice(0, 2).join("");
  return letters.toUpperCase();
}

const DAY_MS = 86_400_000;
const daysTo = (day: string, today: string) => Math.round((Date.parse(day.slice(0, 10)) - Date.parse(today)) / DAY_MS);

export const lastSevenDays = (today: string): string[] =>
  Array.from({ length: 7 }, (_, i) => new Date(Date.parse(today) - (6 - i) * DAY_MS).toISOString().slice(0, 10));

/** The newest document of each kind, with how long it has left. */
function documentStates(docs: OrgDocument[], today: string): (DocumentState & { type: string; endsOn: string | null; days: number | null })[] {
  return ORG_DOCUMENT_SLOTS.map((slot) => {
    const doc = docs.filter((d) => d.type === slot.documentType).sort((a, b) => b.addedAt.localeCompare(a.addedAt))[0];
    const days = doc?.endsOn ? daysTo(doc.endsOn, today) : null;
    const base = { type: slot.documentType, label: slot.label, fileName: doc?.fileName ?? null, endsOn: doc?.endsOn ?? null, days };
    if (!doc) return { ...base, tone: "muted", text: "Not on file" };
    if (days == null) return slot.needsExpiry ? { ...base, tone: "warning", text: "No end date" } : { ...base, tone: "success", text: "On file" };
    if (days < 0) return { ...base, tone: "danger", text: `Ended ${onDay(doc.endsOn!, today).replace(/^on /, "")}` };
    if (days > ATTENTION_THRESHOLDS.documentExpiryWarnDays) return { ...base, tone: "success", text: "On file" };
    return { ...base, tone: "warning", text: days === 0 ? "Ends today" : `${plural(days, "day")} left` };
  });
}

/** "Completed job not invoiced (2) and Driving licence expired", the commonest first. */
function topAlerts(alerts: AttentionException[]): string {
  const counts = new Map<string, number>();
  for (const { title } of alerts.map(alertWords)) counts.set(title, (counts.get(title) ?? 0) + 1);
  return listText([...counts].sort((a, b) => b[1] - a[1]).map(([title, n]) => (n > 1 ? `${title} (${n})` : title)));
}

const isAdmin = (p: Person) => p.role === "admin" || p.role === "super_admin";
/** "Legal name" is "legal name" inside a sentence. "VAT certificate" keeps its capitals. */
const lower = (label: string) => (/^.[A-Z]/.test(label) ? label : label.charAt(0).toLowerCase() + label.slice(1));
const onDay = (day: string, today: string) => {
  const text = dayText(day, today);
  return /^(Today|Tomorrow|Yesterday)$/.test(text) ? text.toLowerCase() : `on ${text}`;
};

export function assessOrg(org: OrgRow, from: OrgSources, today: string): OrgLine {
  const profile = `/super-admin/orgs/${org.id}`;
  const setUpPage = `${profile}/complete`;
  const people = from.people?.filter((p) => p.orgId === org.id && p.role !== "client" && !p.archived) ?? null;
  const active = people?.filter((p) => p.status === "active") ?? [];
  const invited = people?.filter((p) => p.status === "pending_activation") ?? [];
  const documents = from.documents ? documentStates(from.documents.filter((d) => d.orgId === org.id), today) : null;
  // An organisation's own documents have their own line, so they are not counted twice here.
  const urgent = from.alerts?.filter((a) => a.orgId === org.id && isUrgent(a) && !a.actionRoute.startsWith(profile)) ?? null;
  const setUp = setUpSteps(org);
  const done = stepsDone(setUp);
  const needs: OrgNeed[] = [];
  const good: OrgFact[] = [];

  for (const doc of documents ?? []) {
    if (doc.days == null || doc.days > ATTENTION_THRESHOLDS.documentExpiryWarnDays) continue;
    const ended = doc.days < 0;
    const name = lower(doc.label);
    const when = `${ended ? "ended" : "ends"} ${onDay(doc.endsOn!, today)}`;
    needs.push({
      key: ended ? "licence-ended" : "licence-ending", tone: ended ? "danger" : "warning",
      text: `Renew the ${name}`, headline: `The ${name} ${when}`, because: `whose ${name} ${when}`,
      extra: doc.days > 1 ? `That is ${doc.days} days away` : undefined,
      advice: { title: `Add the renewed ${name}`, reason: "It goes in the last step of set-up, with its new end date.", button: "Add it", to: setUpPage },
    });
  }

  if (org.vat_registered && !org.vat_number?.trim()) {
    needs.push({
      key: "vat-number", tone: "danger", text: "Add the VAT number", headline: "VAT is on but no VAT number is saved",
      because: "which charges VAT but has no VAT number saved",
      advice: { title: "Add the VAT number", reason: "A VAT invoice must show it. If they aren't registered, turn VAT off instead.", button: "Add the number", to: setUpPage },
    });
  } else good.push(org.vat_registered ? { tone: "ok", text: "VAT is on, with its number saved" } : { tone: "none", text: "VAT is off, so invoices carry no VAT" });

  if (urgent?.length) {
    const one = urgent.length === 1;
    needs.push({
      key: "alerts", tone: "danger", text: `Check ${plural(urgent.length, "urgent alert")}`,
      headline: `${countWord(urgent.length, true)} urgent ${one ? "alert is" : "alerts are"} open`,
      because: `which has ${plural(urgent.length, "urgent alert")} open`,
      advice: { title: `Look at the urgent ${one ? "alert" : "alerts"}`, reason: `${topAlerts(urgent)}.`, button: "See alerts", to: `/super-admin/attention?org=${org.id}` },
    });
  } else if (urgent && !from.someAlertsMissing) good.push({ tone: "ok", text: "No urgent alerts are open" });

  if (done < setUp.length) {
    const next = setUp.find((s) => s.missing.length)!;
    const toAdd = setUp.flatMap((s) => s.missing);
    needs.push({
      key: "set-up", tone: "warning", text: "Finish setting up", headline: "Set-up isn't finished", because: "which isn't fully set up",
      extra: toAdd.length > next.missing.length ? `Still to add after that: ${listText(toAdd.slice(next.missing.length).map(lower), 4)}` : undefined,
      advice: { title: `Add the ${listText(next.missing.map(lower))}`, reason: `${done ? countWord(done, true) : "None"} of the three steps ${done === 1 ? "is" : "are"} done.`, button: "Carry on set-up", to: setUpPage },
    });
  } else good.push({ tone: "ok", text: "Set-up is complete" });

  if (people && !people.length) {
    needs.push({
      key: "people", tone: "warning", text: "Invite its first user", headline: "Nobody has an account yet", because: "which nobody can sign in to yet",
      advice: { title: "Invite its first user", reason: `Choose ${org.name} as the organisation in the form.`, button: "Invite someone", to: "/super-admin/users", state: { openCreate: true } },
    });
  } else if (people && ![...active, ...invited].some(isAdmin)) {
    needs.push({
      key: "admin", tone: "warning", text: "Choose an admin", headline: "Nobody there is an admin", because: "which has no admin",
      advice: { title: "Make one of its users an admin", button: "Open users", to: "/super-admin/users" },
    });
  } else if (people) {
    const admins = active.filter(isAdmin).length;
    good.push({
      tone: "ok",
      text: `${active.length === 1 ? "1 person" : `${active.length} people`} can sign in, ${admins === 1 ? "one is an admin" : `${countWord(admins)} are admins`}${invited.length ? `, and ${plural(invited.length, "invite")} not used yet` : ""}`,
    });
  }

  if (!hasBankDetails(org)) {
    needs.push({
      key: "bank", tone: "warning", text: "Add bank details", headline: "Invoices don't say where to pay", because: "whose invoices don't say where to pay",
      advice: { title: "Add its bank details", reason: "They print on every invoice, so clients know where to pay.", button: "Add bank details", to: `${profile}#invoicing` },
    });
  } else good.push({ tone: "ok", text: "Bank details are on its invoices" });

  needs.sort((a, b) => Number(a.tone === "warning") - Number(b.tone === "warning"));
  const own = from.moves?.filter((m) => m.orgId === org.id);
  return {
    id: org.id, name: org.name, initials: initials(org.name), org, needs,
    checked: !!from.people && !!from.documents && !!from.alerts && !from.someAlertsMissing,
    // The first need is the panel's heading, so only what it adds is listed under it.
    facts: [
      ...(needs[0]?.extra ? [{ tone: "none" as const, text: needs[0].extra }] : []),
      ...needs.slice(1).map((n) => ({ tone: "alert" as const, text: n.headline })),
      ...good,
    ],
    setUp,
    documents: documents?.map(({ label, text, tone, fileName }) => ({ label, text, tone, fileName })) ?? null,
    users: people ? people.filter((p) => p.status !== "suspended").length : null,
    moves: own ? lastSevenDays(today).map((day) => own.filter((m) => m.day === day).length) : null,
  };
}

const rank = (l: OrgLine) => (l.needs[0]?.tone === "danger" ? 0 : l.needs.length ? 1 : l.checked ? 3 : 2);
const sum = (l: OrgLine) => l.moves?.reduce((a, b) => a + b, 0) ?? 0;

/** Most urgent first. Between two of the same kind, the busier one. */
export const byNeed = (a: OrgLine, b: OrgLine) => rank(a) - rank(b) || sum(b) - sum(a) || a.name.localeCompare(b.name);

export function platformHeadline(lines: OrgLine[]): { title: string; detail: string } {
  const total = lines.length;
  if (!total) return { title: "No organisations yet.", detail: "Add the first one with New organisation, at the top of the page." };
  const needing = lines.filter((l) => l.needs.length);
  const first = needing[0];
  if (!first) {
    if (!lines.every((l) => l.checked)) return { title: "Nothing found so far.", detail: "Some checks didn't load, so this isn't the full picture." };
    return { title: "Nothing needs you right now.", detail: total === 1 ? `Every check on ${lines[0].name} came back clear.` : `Every check on all ${countWord(total)} organisations came back clear.` };
  }
  const start = `Start with ${first.name}, ${first.needs[0].because}.`;
  if (total === 1) return { title: `${first.name} needs something from you.`, detail: `${first.needs[0].headline}.` };
  if (needing.length === total) return { title: `${total === 2 ? "Both" : `All ${countWord(total)}`} organisations need something from you.`, detail: start };
  return { title: `${countWord(needing.length, true)} of ${countWord(total)} organisations ${needing.length === 1 ? "needs" : "need"} something from you.`, detail: start };
}
