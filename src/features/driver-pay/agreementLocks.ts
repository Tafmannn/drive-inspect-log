// Which agreement options clash, and what the form does about it. Pure rules:
// locksFor() says what cannot be chosen and why; settle() moves a form off a
// clashing option and says what it changed. The server refuses the same
// uncalculable terms (migration 20261223230000).
import { AGGREGATE_KINDS, DAY_KINDS, JOB_BASES, emptyPay, kindNames, londonInstant, sameRate, startInstant, ukLongDate, validRate,
  type AgreementForm, type ExtraKind, type Pay, type PayKind, type Special, type Terms, type Unit } from "./agreementModel";

export type Boundary = "day" | "week" | "month";
export interface StartRule { needs: Boundary[]; text: string }
export interface VersionStart { version: number; start: string; terms: Terms }
/** "latest" is the version that starts last. "versions" lets a past start find the versions either side of it. */
export interface LockContext { now: Date; latestStart: string | null; latestTerms?: Terms | null; versions?: VersionStart[] }
export const BACKDATE_DAYS = 366;
/** The versions that would sit immediately before and after a start. Null means now. */
export function neighbours(ctx: Pick<LockContext, "now" | "versions"> | undefined, start: string | null): { before?: VersionStart; after?: VersionStart } {
  const at = (start ? new Date(start) : ctx?.now ?? new Date()).getTime(), time = (v: VersionStart) => new Date(v.start).getTime();
  const sorted = [...(ctx?.versions ?? [])].sort((a, b) => time(a) - time(b));
  const earlier = sorted.filter(v => time(v) < at);
  return { before: earlier[earlier.length - 1], after: sorted.find(v => time(v) > at) };
}
const termsBefore = (ctx: LockContext | undefined, form: AgreementForm) => ctx?.versions ? neighbours(ctx, startInstant(form)).before?.terms ?? null : ctx?.latestTerms;
/** The start rule against the version this one would follow. */
export const ruleFor = (form: AgreementForm, ctx?: LockContext) => startRule(form, termsBefore(ctx, form));
export interface Locks { fullAbort: string | null; extras: Partial<Record<ExtraKind, string>>; percent: string | null; startNow: string | null; start: StartRule | null; removeBase: string | null }

const kindsOf = (form: AgreementForm) => [...form.bases, ...Object.values(form.extras), ...form.specials].map(p => p!.kind);
const hasJobPay = (form: AgreementForm) => form.bases.some(b => JOB_BASES.includes(b.kind));
export const usesAggregates = (form: AgreementForm) => kindsOf(form).some(k => AGGREGATE_KINDS.includes(k));
const list = (items: string[]) => items.length < 2 ? items.join("") : items.slice(0, -1).join(", ") + " and " + items[items.length - 1];

// ---- Start boundary --------------------------------------------------------
type Facts = Pick<Terms, "currency" | "currency_exponent" | "settlement_cycle"> & { pays: { kind: PayKind; unit: Unit }[] };
const factsOf = (form: AgreementForm): Facts => ({ currency: form.currency.trim().toUpperCase(), currency_exponent: form.exponent, settlement_cycle: form.cycle, pays: [...form.bases, ...Object.values(form.extras) as Pay[], ...form.specials] });
/** A day, retainer or settlement that mixes two agreements is refused later, so the change must fall between them. */
export function startRule(form: AgreementForm, latest?: Terms | null): StartRule | null {
  if (!latest) return null;
  const before: Facts = { ...latest, pays: latest.rules.components }, after = factsOf(form), pays = [...before.pays, ...after.pays], needs = new Set<Boundary>(), why: string[] = [];
  if (pays.some(p => DAY_KINDS.includes(p.kind))) { needs.add("day"); why.push(pays.some(p => p.kind === "per_day") ? "daily pay" : "the daily guarantee"); }
  const retainers = new Set(pays.filter(p => p.kind === "retainer").map(p => p.unit));
  if (retainers.size) { if (retainers.has("week")) needs.add("week"); if (retainers.has("month")) needs.add("month"); why.push("the retainer"); }
  const cycles = new Set([before.settlement_cycle, after.settlement_cycle]), currency = before.currency !== after.currency || before.currency_exponent !== after.currency_exponent;
  if (cycles.size > 1) why.push("the new settlement cycle");
  if (currency) why.push("the new currency");
  if (cycles.size > 1 || currency) { if (cycles.has("weekly")) needs.add("week"); if (cycles.has("monthly")) needs.add("month"); }
  if (!needs.size) return null;
  const when = needs.has("week") && needs.has("month") ? "a Monday that is also the 1st of a month" : needs.has("week") ? "a Monday" : needs.has("month") ? "the 1st of a month" : "midnight";
  return { needs: [...needs], text: `Must start at ${when === "midnight" ? when : "midnight on " + when} because of ${list(why)}. One day or pay period cannot mix two agreements.` };
}
/** startAt is UK wall time, YYYY-MM-DDTHH:MM. */
export function fitsBoundary(startAt: string, needs: Boundary[]): boolean {
  if (!/^\d{4}-\d{2}-\d{2}T00:00$/.test(startAt)) return false;
  const day = new Date(startAt.slice(0, 10) + "T00:00:00Z");
  return (!needs.includes("week") || day.getUTCDay() === 1) && (!needs.includes("month") || day.getUTCDate() === 1);
}
/** The last UK midnights that satisfy the rule and may still be used, newest first. */
export function pastStarts(needs: Boundary[], now: Date, count: number): string[] {
  const found: string[] = [], day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  for (let i = 0; i < BACKDATE_DAYS && found.length < count; i++, day.setUTCDate(day.getUTCDate() - 1)) {
    const local = day.toISOString().slice(0, 10) + "T00:00", at = londonInstant(local);
    if (at && new Date(at) <= now && fitsBoundary(local, needs)) found.push(local);
  }
  return found;
}
/** The next UK midnights that satisfy the rule, strictly after the given instant. */
export function nextStarts(needs: Boundary[], after: Date, count: number): string[] {
  const found: string[] = [], day = new Date(Date.UTC(after.getUTCFullYear(), after.getUTCMonth(), after.getUTCDate()));
  // A Monday on the 1st always occurs within 14 months; the cap only stops a runaway loop.
  for (let i = 0; i < 4000 && found.length < count; i++, day.setUTCDate(day.getUTCDate() + 1)) {
    const local = day.toISOString().slice(0, 10) + "T00:00", at = londonInstant(local);
    if (at && new Date(at) > after && fitsBoundary(local, needs)) found.push(local);
  }
  return found;
}
export const earliestStart = (ctx: LockContext) => ctx.latestStart && new Date(ctx.latestStart) > ctx.now ? new Date(ctx.latestStart) : ctx.now;

// ---- Locks -----------------------------------------------------------------
function extraLock(form: AgreementForm, kind: ExtraKind): string | null {
  const special = (k: PayKind) => form.specials.some(s => s.kind === k), only = (k: PayKind) => form.bases.length === 1 && form.bases[0].kind === k;
  if (!form.bases.length) return null;
  if (kind === "minimum_job" && form.method === "flat") return "Not needed: every job already pays the flat fee";
  if (kind === "minimum_job" && !hasJobPay(form)) return "Needs mileage, job or hourly pay to top up";
  if (kind === "minimum_job" && only("per_job") && !special("per_job")) return "Not needed: every job already pays the job rate";
  if (kind === "daily_guarantee" && form.bases.some(b => b.kind === "per_day") && !hasJobPay(form) && !special("per_day")) return "Not needed: the daily rate already sets the day's pay";
  return null;
}
export function locksFor(form: AgreementForm, ctx?: LockContext): Locks {
  const kinds = kindsOf(form), what = kinds.includes("per_day") ? "Daily pay has" : kinds.includes("retainer") ? "A retainer has" : "A daily guarantee has", start = ruleFor(form, ctx);
  const extras: Locks["extras"] = {};
  for (const kind of ["minimum_job", "daily_guarantee"] as const) { const reason = extraLock(form, kind); if (reason) extras[kind] = reason; }
  return { fullAbort: usesAggregates(form) ? what + " no amount for a single job, so aborted jobs need a fixed fee." : null, extras,
    percent: form.bases.length && !hasJobPay(form) ? "A percentage needs mileage, job or hourly pay, so use a fixed amount." : null,
    startNow: start && "Locked: this change must start on a set date.", start, removeBase: form.method === "hybrid" && form.bases.length <= 2 ? "Hybrid pay needs at least two pay types. Add another before removing one." : null };
}
/** Pay types a customer or vehicle rate may replace. A retainer covers a whole week or month, not one customer's jobs. */
export const specialKinds = (form: AgreementForm, locks: Locks, all: readonly ExtraKind[]): PayKind[] => [...form.bases.map(b => b.kind).filter(k => k !== "retainer"), ...all.filter(k => !locks.extras[k])];

/** A top-up that is no higher than the pay it tops up would never pay anything. */
export function pointlessTopUp(form: AgreementForm, kind: "minimum_job" | "daily_guarantee"): string | null {
  const base = form.bases.find(b => b.kind === (kind === "minimum_job" ? "per_job" : "per_day")), top = form.extras[kind];
  if (!base || !top || !validRate(base.rate) || !validRate(top.rate) || form.specials.some(s => s.kind === base.kind)) return null;
  const units = (v: string) => { const [whole, fraction = ""] = v.trim().split("."); return BigInt(whole + fraction.padEnd(4, "0")); };
  return units(top.rate) > units(base.rate) && !sameRate(top.rate, base.rate) ? null : `This must be more than the ${kindNames[base.kind].toLowerCase()}, or it never pays anything.`;
}

// ---- Settling --------------------------------------------------------------
/** Moves a start that breaks the boundary rule to the next allowed one. A chosen past date is never pushed into the future. */
function settleStart(form: AgreementForm, ctx: LockContext, notes: string[]) {
  const rule = ruleFor(form, ctx), chosen = startInstant(form);
  if (!rule || (form.starts !== "now" && (!chosen || fitsBoundary(form.startAt, rule.needs)))) return;
  const earliest = earliestStart(ctx), usable = chosen && (new Date(chosen) > earliest || new Date(chosen) <= ctx.now);
  const [first = ""] = nextStarts(rule.needs, usable ? new Date(chosen) : earliest, 1);
  form.starts = "date"; form.startAt = first;
  if (first) notes.push(`Start moved to ${ukLongDate(londonInstant(first)!)}.`);
}
/** Moves a form off every clashing option. "previous" lets a forced choice be released again. Typed amounts are never reused for a different unit. */
export function settle(next: AgreementForm, previous: AgreementForm | null, ctx?: LockContext): { form: AgreementForm; notes: string[] } {
  const notes: string[] = [], form: AgreementForm = { ...next, extras: { ...next.extras }, specials: [...next.specials] };
  const kept = form.specials.filter(s => s.kind !== "retainer" && (![...JOB_BASES, "per_day"].includes(s.kind) || form.bases.some(b => b.kind === s.kind)));
  const fixed = <T extends Pay>(pay: T): T => ({ ...pay, ...emptyPay(pay.kind, "job") });
  // Dropping a special can make a top-up redundant, so specials are settled first.
  let locks = locksFor({ ...form, specials: kept }, ctx);
  const specials = kept.filter(s => !locks.extras[s.kind as ExtraKind]).map((s): Special => locks.percent && s.unit === "percent" ? fixed(s) : s), removed = form.specials.length - specials.length;
  if (removed) notes.push(`Removed ${removed} special ${removed === 1 ? "rate" : "rates"} that did not fit this pay type.`);
  if (specials.some((s, i) => s.rate !== kept.filter(k => !locks.extras[k.kind as ExtraKind])[i].rate)) notes.push("Special percentages are now fixed amounts. Enter the new amounts.");
  form.specials = specials; locks = locksFor(form, ctx);
  for (const kind of Object.keys(form.extras) as ExtraKind[]) {
    const pay = form.extras[kind]!;
    if (locks.extras[kind]) { delete form.extras[kind]; notes.push(`${kindNames[kind]} switched off. ${locks.extras[kind]}.`); }
    else if (locks.percent && pay.unit === "percent") { form.extras[kind] = fixed(pay); if (pay.rate.trim()) notes.push(`${kindNames[kind]} is now a fixed amount. Enter the new amount.`); }
  }
  if (usesAggregates(form)) { if (form.abortMode !== "fixed") { form.abortMode = "fixed"; notes.push("Aborted jobs now use a fixed fee. Enter it in Rates."); } }
  else if (previous && usesAggregates(previous) && !form.abortRate.trim()) form.abortMode = "full_agreed";
  if (!kindsOf(form).some(k => DAY_KINDS.includes(k))) form.partialDay = "full_day";
  if (form.currency.trim().toUpperCase() === "GBP") form.exponent = 2;
  if (ctx) settleStart(form, ctx, notes);
  return { form, notes };
}
