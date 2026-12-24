// Pure rules for the guided agreement screens: form <-> stored terms, checks,
// readable wording and example earnings. Every amount goes through
// calculationV1 (BigInt); rates stay decimal strings and are never parsed as
// floating point. An unknown amount is reported as unknown, never as zero.
import { EXPENSE_CATEGORIES, expenseCategoryOptions } from "@/lib/expenseApi";
import { calculateDriverPayV1, type CalculationTerms } from "./calculationV1";
import { formatMinor, type Agreement } from "./workspaceApi";
import { BACKDATE_DAYS, neighbours, ruleFor, type LockContext, fitsBoundary, locksFor, pointlessTopUp, startRule, usesAggregates } from "./agreementLocks";

export const BASE_KINDS = ["per_mile", "per_job", "per_day", "hourly", "retainer"] as const;
export const EXTRA_KINDS = ["minimum_job", "waiting", "weekend_uplift", "bank_holiday_uplift", "overnight", "urgent", "repositioning", "daily_guarantee"] as const;
export type BaseKind = typeof BASE_KINDS[number];
export type ExtraKind = typeof EXTRA_KINDS[number];
export type PayKind = BaseKind | ExtraKind;
export type Method = BaseKind | "flat" | "hybrid" | "";
export type Unit = "mile" | "graduated_miles" | "job" | "day" | "hour" | "week" | "month" | "night" | "percent";
export interface Band { upTo: string; rate: string }
/** freeMinutes is the unpaid start of waiting time. Blank means waiting is paid from the first minute. */
export interface Pay { kind: PayKind; unit: Unit; rate: string; bands: Band[]; freeMinutes?: string }
export interface Special extends Pay { id: string; client: string; vehicle: string }
export interface AgreementForm {
  method: Method; bases: Pay[]; extras: Partial<Record<ExtraKind, Pay>>; specials: Special[];
  partialDay: "full_day" | "approved_fraction"; abortMode: "full_agreed" | "fixed"; abortRate: string; abortStage: "any" | "collection";
  expenses: string[]; receipt: boolean;
  /** Share repaid, by category. A category that is not listed is repaid in full; a blank one still needs an answer. */
  repaid: Record<string, string>; priorApproval: string[];
  cycle: "weekly" | "monthly"; vat: "none" | "exclusive" | "inclusive"; vatRate: string; currency: string; exponent: number;
  starts: "now" | "date"; startAt: string; reference: string; reason: string;
}
export type Step = 0 | 1 | 2 | 3;
export interface Issue { step: Step; field: string; message: string; short: string }
export const fieldId = (field: string) => "agreement-" + field;
export const issueFor = (issues: Issue[], field: string) => issues.find(i => i.field === field)?.message;
export interface Rules {
  schema_version: 1; base_stack: "single" | "additive"; rounding: "half_up_per_component"; partial_day: AgreementForm["partialDay"];
  hourly_breaks: "approved_net_hours"; abort: { mode: "full_agreed" } | { mode: "fixed"; rate: string; stage?: "collection" };
  expense_policy: { allowed_categories: string[]; receipt_required: boolean; repaid_percent?: Record<string, string>; prior_approval?: string[] }; components: StoredPay[];
}
export interface StoredPay { kind: PayKind; unit: Unit; rate?: string; bands?: { up_to: string | null; rate: string }[]; client_id?: string; vehicle_type?: string; free_minutes?: string }
export type Terms = Pick<Agreement, "currency" | "currency_exponent" | "vat_mode" | "vat_rate" | "settlement_cycle"> & { rules: Rules };

export const kindNames: Record<PayKind, string> = {
  per_mile: "Mileage rate", per_job: "Job rate", per_day: "Daily rate", hourly: "Hourly rate", retainer: "Retainer",
  minimum_job: "Minimum job payment", waiting: "Waiting time", weekend_uplift: "Weekend premium", bank_holiday_uplift: "Bank holiday premium",
  overnight: "Overnight allowance", urgent: "Urgent job premium", repositioning: "Repositioning miles", daily_guarantee: "Daily guarantee",
};
export const unitChoices: Record<PayKind, Unit[]> = {
  per_mile: ["mile", "graduated_miles"], per_job: ["job"], per_day: ["day"], hourly: ["hour"], retainer: ["week", "month"],
  minimum_job: ["job"], waiting: ["hour"], weekend_uplift: ["percent", "job"], bank_holiday_uplift: ["percent", "job"],
  overnight: ["night"], urgent: ["percent", "job"], repositioning: ["mile"], daily_guarantee: ["day"],
};
const unitWords: Record<Unit, string> = { mile: "per mile", graduated_miles: "per mile", job: "per job", day: "per day", hour: "per hour", week: "per week", month: "per month", night: "per night", percent: "%" };
export const unitWord = (unit: Unit) => unitWords[unit];
export const DAY_KINDS: PayKind[] = ["per_day", "daily_guarantee"];
export const AGGREGATE_KINDS: PayKind[] = [...DAY_KINDS, "retainer"];
export const JOB_BASES: PayKind[] = ["per_mile", "per_job", "hourly"];
/** A fee that covers the first miles of a job, then a rate for each mile after: a job rate plus mileage whose first band pays nothing. */
export const isFlatPlusMiles = (pays: { kind: PayKind; bands?: { rate: string }[]; unit: Unit }[]) => {
  const mile = pays.find(p => p.kind === "per_mile");
  return pays.length === 2 && pays.some(p => p.kind === "per_job") && mile?.unit === "graduated_miles" && mile.bands?.length === 2 && zero(mile.bands[0].rate);
};
const isBase = (kind: PayKind): kind is BaseKind => (BASE_KINDS as readonly string[]).includes(kind);

export const emptyPay = (kind: PayKind, unit: Unit = unitChoices[kind][0]): Pay => ({ kind, unit, rate: "", bands: [{ upTo: "", rate: "" }, { upTo: "", rate: "" }] });
export function blankForm(): AgreementForm {
  // "On a date" is the default so nobody starts a new rate immediately by accident.
  return { method: "", bases: [], extras: {}, specials: [], partialDay: "full_day", abortMode: "full_agreed", abortRate: "", abortStage: "any",
    expenses: [], receipt: true, repaid: {}, priorApproval: [], cycle: "weekly", vat: "none", vatRate: "20", currency: "GBP", exponent: 2, starts: "date", startAt: "", reference: "", reason: "" };
}
export function chooseMethod(form: AgreementForm, method: Exclude<Method, "">): AgreementForm {
  const keep = (kind: BaseKind) => form.bases.find(b => b.kind === kind) ?? emptyPay(kind);
  if (method === "flat") {
    if (form.method === "flat") return form;
    const mile = keep("per_mile");
    return { ...form, method, bases: [keep("per_job"), { ...mile, unit: "graduated_miles", rate: "", bands: [{ upTo: "", rate: "0" }, { upTo: "", rate: mile.unit === "mile" ? mile.rate : "" }] }] };
  }
  // The free first miles belong to the flat fee, so mileage alone goes back to one plain rate.
  if (form.method === "flat" && method === "per_mile") return { ...form, method, bases: [{ ...emptyPay("per_mile"), rate: keep("per_mile").bands[1].rate }] };
  if (method !== "hybrid") return { ...form, method, bases: [keep(method)] };
  const bases = form.bases.length ? form.bases : [keep("per_day")];
  return { ...form, method, bases: bases.length > 1 ? bases : [...bases, emptyPay(bases[0].kind === "per_mile" ? "per_day" : "per_mile")] };
}

// ---- Stored terms <-> form -------------------------------------------------
function store(pay: Pay): StoredPay {
  return pay.unit === "graduated_miles"
    ? { kind: pay.kind, unit: pay.unit, bands: pay.bands.map((b, i) => ({ up_to: i === pay.bands.length - 1 ? null : b.upTo.trim(), rate: b.rate.trim() })) }
    : { kind: pay.kind, unit: pay.unit, rate: pay.rate.trim(), ...(pay.kind === "waiting" && pay.freeMinutes?.trim() ? { free_minutes: pay.freeMinutes.trim() } : {}) };
}
/** Only what the agreement adds is stored: a full repayment and an empty list leave the policy as it always was. */
function expensePolicy(form: AgreementForm): Rules["expense_policy"] {
  const shares = form.expenses.map(name => [name, (form.repaid[name] ?? "100").trim()]).filter(([, share]) => !sameRate(share, "100")), agreed = form.priorApproval.filter(name => form.expenses.includes(name));
  return { allowed_categories: form.expenses, receipt_required: form.receipt, ...(shares.length ? { repaid_percent: Object.fromEntries(shares) as Record<string, string> } : {}), ...(agreed.length ? { prior_approval: agreed } : {}) };
}
export function toRules(form: AgreementForm): Rules {
  const extras = EXTRA_KINDS.flatMap(kind => form.extras[kind] ? [store(form.extras[kind]!)] : []);
  const specials = form.specials.map(s => ({ ...store(s), ...(s.client ? { client_id: s.client } : {}), ...(s.vehicle.trim() ? { vehicle_type: s.vehicle.trim().toLowerCase() } : {}) }));
  return { schema_version: 1, base_stack: form.bases.length > 1 ? "additive" : "single", rounding: "half_up_per_component", partial_day: form.partialDay,
    hourly_breaks: "approved_net_hours", abort: form.abortMode === "fixed" ? { mode: "fixed", rate: form.abortRate.trim(), ...(form.abortStage === "collection" ? { stage: "collection" as const } : {}) } : { mode: "full_agreed" },
    expense_policy: expensePolicy(form), components: [...form.bases.map(store), ...extras, ...specials] };
}
export function toTerms(form: AgreementForm): Terms {
  return { currency: form.currency.trim().toUpperCase(), currency_exponent: form.exponent, vat_mode: form.vat, vat_rate: form.vat === "none" ? "0" : form.vatRate.trim(), settlement_cycle: form.cycle, rules: toRules(form) };
}
export function termsOf(a: Agreement): Terms {
  return { currency: a.currency, currency_exponent: a.currency_exponent, vat_mode: a.vat_mode, vat_rate: String(a.vat_rate), settlement_cycle: a.settlement_cycle, rules: a.rules as unknown as Rules };
}
const unstore = (c: StoredPay): Pay => ({ ...emptyPay(c.kind, c.unit), rate: c.rate ?? "", ...(c.free_minutes ? { freeMinutes: c.free_minutes } : {}), ...(c.bands ? { bands: c.bands.map(b => ({ upTo: b.up_to ?? "", rate: b.rate })) } : {}) });
/** Copies pay terms only. Start date, reference and reason are always entered afresh. */
export function formFromTerms(t: Terms): AgreementForm {
  const scoped = (c: StoredPay) => !!(c.client_id || c.vehicle_type), plain = t.rules.components.filter(c => !scoped(c));
  const bases = plain.filter(c => isBase(c.kind)).map(unstore);
  const flat = isFlatPlusMiles(bases) && !t.rules.components.some(c => c.kind === "minimum_job");
  return { ...blankForm(), method: flat ? "flat" : bases.length > 1 ? "hybrid" : (bases[0]?.kind as BaseKind | undefined) ?? "", bases,
    extras: Object.fromEntries(plain.filter(c => !isBase(c.kind)).map(c => [c.kind, unstore(c)])),
    specials: t.rules.components.filter(scoped).map((c, i) => ({ ...unstore(c), id: "copied-" + i, client: c.client_id ?? "", vehicle: c.vehicle_type ?? "" })),
    partialDay: t.rules.partial_day, abortMode: t.rules.abort.mode, abortRate: t.rules.abort.mode === "fixed" ? t.rules.abort.rate : "", abortStage: t.rules.abort.mode === "fixed" && t.rules.abort.stage ? t.rules.abort.stage : "any",
    expenses: [...t.rules.expense_policy.allowed_categories], receipt: t.rules.expense_policy.receipt_required, repaid: { ...t.rules.expense_policy.repaid_percent }, priorApproval: [...t.rules.expense_policy.prior_approval ?? []],
    cycle: t.settlement_cycle === "monthly" ? "monthly" : "weekly", vat: t.vat_mode as AgreementForm["vat"], vatRate: t.vat_mode === "none" ? "20" : plainDecimal(String(t.vat_rate)), currency: t.currency, exponent: t.currency_exponent };
}

// ---- Drafts ----------------------------------------------------------------
export const draftPayload = (form: AgreementForm, step: Step) => ({ v: 1, step, form });
const record = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isPay = (x: unknown): boolean => record(x) && typeof x.rate === "string" && typeof x.kind === "string" && Object.prototype.hasOwnProperty.call(unitChoices, x.kind)
  && unitChoices[x.kind as PayKind].includes(x.unit as Unit) && Array.isArray(x.bands) && x.bands.length >= 2 && x.bands.every(b => record(b) && typeof b.upTo === "string" && typeof b.rate === "string") && (x.freeMinutes === undefined || typeof x.freeMinutes === "string");
/** null means the saved draft is not one this screen can open safely. */
export function readDraft(payload: unknown): { form: AgreementForm; step: Step } | null {
  if (!record(payload) || payload.v !== 1 || ![0, 1, 2, 3].includes(payload.step as number) || !record(payload.form)) return null;
  // A draft saved before these answers existed opens with their defaults.
  const f: Record<string, unknown> = { abortStage: "any", repaid: {}, priorApproval: [], ...payload.form }, blank = blankForm();
  if ((Object.keys(blank) as (keyof AgreementForm)[]).some(k => typeof f[k] !== typeof blank[k] || Array.isArray(f[k]) !== Array.isArray(blank[k]))) return null;
  const form = f as unknown as AgreementForm;
  const allowed: [unknown, unknown[]][] = [[form.method, ["", "flat", "hybrid", ...BASE_KINDS]], [form.partialDay, ["full_day", "approved_fraction"]], [form.abortMode, ["full_agreed", "fixed"]], [form.abortStage, ["any", "collection"]],
    [form.cycle, ["weekly", "monthly"]], [form.vat, ["none", "exclusive", "inclusive"]], [form.starts, ["now", "date"]], [form.exponent, [0, 1, 2, 3, 4]]];
  if (allowed.some(([value, choices]) => !choices.includes(value)) || ![...form.expenses, ...form.priorApproval, ...Object.values(form.repaid)].every(x => typeof x === "string")) return null;
  if (!form.bases.every(b => isPay(b) && isBase(b.kind)) || !Object.entries(form.extras).every(([k, v]) => isPay(v) && v!.kind === k && !isBase(v!.kind))) return null;
  if (form.method === "flat" && !isFlatPlusMiles(form.bases)) return null;
  if (!form.specials.every(s => isPay(s) && typeof s.id === "string" && typeof s.client === "string" && typeof s.vehicle === "string")) return null;
  return { form, step: payload.step as Step };
}

// ---- Decimals and UK time --------------------------------------------------
const RATE = /^(0|[1-9]\d{0,9})(\.\d{1,4})?$/;
/** Moves a typed amount by a step, exactly, and never below zero. A blank or unreadable amount counts from zero. */
export function bump(value: string, step: string, up: boolean): string {
  const from = validRate(value) ? units(value.trim()) : 0n, by = units(step), next = up ? from + by : from > by ? from - by : 0n;
  return fromUnits(next, step.split(".")[1]?.length ?? 0);
}
function fromUnits(value: bigint, places = 0): string {
  const [whole, fraction = ""] = plainDecimal(`${value / 10000n}.${String(value % 10000n).padStart(4, "0")}`).split("."), shown = fraction.padEnd(places, "0");
  return shown ? whole + "." + shown : whole;
}
const units = (value: string) => { const [whole, fraction = ""] = value.split("."); return BigInt(whole) * 10000n + BigInt(fraction.padEnd(4, "0")); };
/** Drops trailing zeros after the point: "0.30" is "0.3", "100.00" is "100", "100" stays "100". */
export function plainDecimal(value: string): string {
  if (!value.includes(".")) return value;
  let end = value.length;
  while (value[end - 1] === "0") end--;
  return value.slice(0, value[end - 1] === "." ? end - 1 : end);
}
export const validRate = (value: string) => RATE.test(value.trim());
export const sameRate = (a: string, b: string) => validRate(a) && validRate(b) && units(a.trim()) === units(b.trim());
const zero = (value: string) => validRate(value) && units(value.trim()) === 0n;
function rateProblem(value: string, name: string, allowZero = false): [string, string] | null {
  const v = value.trim(), label = name.toLowerCase();
  if (!v) return ["Enter the rate from the signed agreement.", "Enter the " + label];
  if (/^\d+\.\d{5,}$/.test(v)) return ["Use up to 4 decimal places.", "Shorten the " + label];
  if (!RATE.test(v)) return ["Enter a plain number, such as 0.30.", "Correct the " + label];
  if (!allowZero && zero(v)) return ["Enter an amount above zero.", "Enter the " + label];
  return null;
}
const londonParts = new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/London", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" });
function londonLocal(at: Date): string {
  const p = Object.fromEntries(londonParts.formatToParts(at).map(x => [x.type, x.value]));
  return `${p.year}-${p.month}-${p.day}T${p.hour}:${p.minute}`;
}
/** UK wall time to an explicit instant. null when the time is blank, malformed or skipped by the clocks. */
export function londonInstant(local: string): string | null {
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(local)) return null;
  // When the clocks go back a time happens twice; the first one (BST) is used.
  for (const offset of ["+01:00", "+00:00"]) {
    const at = new Date(local + ":00" + offset);
    if (!Number.isNaN(at.getTime()) && londonLocal(at) === local) return local + ":00" + offset;
  }
  return null;
}
const london = (iso: string, options: Intl.DateTimeFormatOptions) => new Date(iso).toLocaleString("en-GB", { timeZone: "Europe/London", ...options });
export const ukDate = (iso: string) => london(iso, { day: "numeric", month: "short", year: "numeric" });
export const ukTime = (iso: string) => london(iso, { hour: "2-digit", minute: "2-digit" });
export const ukDateTime = (iso: string) => ukDate(iso) + ", " + ukTime(iso);
export const ukLongDate = (iso: string) => london(iso, { weekday: "long" }) + " " + london(iso, { day: "numeric", month: "long", year: "numeric" });
export const ukShortDay = (iso: string) => london(iso, { weekday: "short" }) + " " + london(iso, { day: "numeric", month: "short" });

// ---- Checks ----------------------------------------------------------------
function payIssues(pay: Pay, field: string, name: string, step: Step, allowZero = false): Issue[] {
  if (pay.unit !== "graduated_miles") {
    const problem = rateProblem(pay.rate, pay.unit === "percent" || pay.kind === "waiting" ? name + " rate" : name, allowZero), free = pay.kind === "waiting" ? pay.freeMinutes?.trim() : "";
    return [...(problem ? [{ step, field, message: problem[0], short: problem[1] }] : []),
      ...(free && (!/^[1-9]\d{0,3}$/.test(free) || Number(free) > 1440) ? [{ step, field: field + "-free", message: "Enter whole minutes, such as 30, or leave this blank.", short: "Correct the unpaid waiting minutes" }] : [])];
  }
  const issues: Issue[] = [];
  let previous = 0n;
  pay.bands.forEach((b, i) => {
    const last = i === pay.bands.length - 1, rate = rateProblem(b.rate, `band ${i + 1} rate`, true);
    if (!last) {
      const ok = validRate(b.upTo) && units(b.upTo.trim()) > previous;
      if (!ok) issues.push({ step, field: `${field}-upto-${i}`, message: i ? "Each band must end after the one before it." : "Enter where this band ends, in miles.", short: `Set where band ${i + 1} ends` });
      else previous = units(b.upTo.trim());
    }
    if (rate) issues.push({ step, field: `${field}-band-${i}`, message: rate[0], short: rate[1] });
  });
  return issues;
}

/** Daily, guaranteed and retainer pay have no per-job amount, so an abort needs a fixed fee. */
export const abortClash = (form: AgreementForm) => form.abortMode === "full_agreed" && usesAggregates(form);

export interface CheckContext extends LockContext { latestVersion?: number }
type StartProblem = [message: string, short: string] | null;
/** A past start covers finished jobs up to the next version, so it must fit against that version too. */
function pastStartIssue(form: AgreementForm, start: string, ctx: CheckContext): StartProblem {
  const at = new Date(start).getTime();
  if (ctx.now.getTime() - at > BACKDATE_DAYS * 86400000) return ["Choose a date within the last year.", "Choose a later start date"];
  const same = ctx.versions?.find(v => new Date(v.start).getTime() === at);
  if (same) return [`Version ${same.version} already starts then. Choose another date.`, "Choose another start date"];
  const { after } = neighbours(ctx, start), rule = after && startRule(form, after.terms);
  if (!after || !rule || fitsBoundary(londonLocal(new Date(after.start)), rule.needs)) return null;
  return [`These terms would run until version ${after.version} starts, ${ukDateTime(after.start)}, which is part-way through a pay period. Keep its settlement cycle and currency, without daily or retainer pay, or start on activation instead.`, "Match the version that follows"];
}
function comingStartIssue(start: string | null, ctx: CheckContext): StartProblem {
  if (!ctx.latestStart || (start ? new Date(start) : ctx.now) > new Date(ctx.latestStart)) return null;
  const which = ctx.latestVersion ? "Version " + ctx.latestVersion : "The latest version";
  return [`${which} starts ${ukDateTime(ctx.latestStart)}. Choose a later date, or cancel it first.`, "Choose a later start date"];
}
function startIssue(form: AgreementForm, ctx: CheckContext): StartProblem {
  const start = startInstant(form);
  if (form.starts === "date" && !start) return [form.startAt ? "That time does not exist in the UK. Choose another." : "Choose when this version starts.", "Choose a start date"];
  const problem = start && new Date(start) <= ctx.now ? pastStartIssue(form, start, ctx) : comingStartIssue(start, ctx);
  if (problem) return problem;
  const rule = ruleFor(form, ctx);
  return rule && (form.starts === "now" || !fitsBoundary(form.startAt, rule.needs)) ? [rule.text, "Choose one of the listed start dates"] : null;
}
function structureIssues(form: AgreementForm, ctx: CheckContext): Issue[] {
  const issues: Issue[] = [], add = (field: string, message: string, short: string) => issues.push({ step: 0, field, message, short });
  if (!form.method) add("method", "Choose how this driver is paid.", "Choose how this driver is paid");
  if (form.method === "hybrid" && form.bases.length < 2) add("method", "Hybrid pay needs two or more pay types.", "Add a second pay type");
  if (form.vat !== "none" && (!validRate(form.vatRate) || units(form.vatRate.trim()) > 1000000n)) add("vatRate", "Enter a VAT rate from 0 to 100.", "Enter the VAT rate");
  if (!/^[A-Z]{3}$/i.test(form.currency.trim())) add("currency", "Use a 3-letter currency code, such as GBP.", "Correct the currency");
  else if (form.currency.trim().toUpperCase() === "GBP" && form.exponent !== 2) add("currency", "GBP always uses 2 decimal places.", "Correct the currency");
  const start = startIssue(form, ctx);
  if (start) issues.push({ step: 0, field: "startAt", message: start[0], short: start[1] });
  return issues;
}
function specialIssues(form: AgreementForm, s: Special, i: number, clients?: { id: string }[]): Issue[] {
  const field = "special-" + s.id, add = (message: string, short: string): Issue => ({ step: 1, field, message, short });
  const issues = payIssues(s, field, "special rate", 1, true);
  if (!s.client && !s.vehicle.trim()) issues.push(add("Choose a customer or enter a vehicle type.", "Say who the special rate is for"));
  if (s.vehicle.trim().length > 100) issues.push(add("Shorten the vehicle type.", "Shorten the vehicle type"));
  if (s.client && clients && !clients.some(c => c.id === s.client)) issues.push(add("This customer is no longer available. Remove the special rate.", "Remove a special rate"));
  if (isBase(s.kind) && !form.bases.some(b => b.kind === s.kind)) issues.push(add(`Add a standard ${kindNames[s.kind].toLowerCase()} first, or remove this special rate.`, "Remove a special rate"));
  const same = (o: Special) => o.kind === s.kind && scoreOf(o) === scoreOf(s) && (!o.client || !s.client || o.client === s.client) && (!o.vehicle.trim() || !s.vehicle.trim() || o.vehicle.trim().toLowerCase() === s.vehicle.trim().toLowerCase());
  if (scoreOf(s) && form.specials.slice(0, i).some(same)) issues.push(add("Two special rates cover the same job. Remove one, or set both a customer and a vehicle type.", "Remove an overlapping special rate"));
  return issues;
}
const scoreOf = (s: Special) => Number(!!s.client) + Number(!!s.vehicle.trim());
function flatIssues(form: AgreementForm): Issue[] {
  const fee = form.bases.find(b => b.kind === "per_job")!, [covered, after] = form.bases.find(b => b.kind === "per_mile")!.bands, issues = payIssues(fee, "per_job", "Flat fee", 1);
  if (!validRate(covered.upTo) || zero(covered.upTo)) issues.push({ step: 1, field: "per_mile-upto-0", message: "Enter how many miles the flat fee covers.", short: "Enter the miles the flat fee covers" });
  const problem = rateProblem(after.rate, "rate per mile");
  if (problem) issues.push({ step: 1, field: "per_mile-band-1", message: problem[0], short: problem[1] });
  return issues;
}
function rateIssues(form: AgreementForm, clients?: { id: string }[]): Issue[] {
  const issues = form.method === "flat" ? flatIssues(form) : form.bases.flatMap(b => payIssues(b, b.kind, kindNames[b.kind], 1));
  const jobBase = form.bases.some(b => JOB_BASES.includes(b.kind));
  for (const kind of EXTRA_KINDS) {
    const pay = form.extras[kind];
    if (!pay) continue;
    issues.push(...payIssues(pay, kind, kindNames[kind], 1));
    if (!jobBase && (kind === "minimum_job" || pay.unit === "percent")) issues.push({ step: 1, field: kind, short: "Switch off the " + kindNames[kind].toLowerCase(),
      message: kind === "minimum_job" ? "This tops up mileage, job or hourly pay. Add one of those, or switch this off." : "A percentage needs mileage, job or hourly pay. Use a fixed amount instead." });
  }
  for (const kind of ["minimum_job", "daily_guarantee"] as const) { const message = pointlessTopUp(form, kind); if (message) issues.push({ step: 1, field: kind, message, short: `Raise the ${kindNames[kind].toLowerCase()}, or switch it off` }); }
  form.specials.forEach((s, i) => {
    issues.push(...specialIssues(form, s, i, clients));
    if (!jobBase && (s.kind === "minimum_job" || s.unit === "percent")) issues.push({ step: 1, field: "special-" + s.id, message: "This needs mileage, job or hourly pay to work from.", short: "Remove a special rate" });
  });
  if (form.abortMode === "fixed") { const p = rateProblem(form.abortRate, "aborted job fee", true); if (p) issues.push({ step: 1, field: "abort", message: p[0], short: p[1] }); }
  if (abortClash(form)) issues.push({ step: 1, field: "abort", short: "Set a fixed fee for aborted jobs", message: locksFor(form).fullAbort! });
  return issues;
}
function expenseIssues(form: AgreementForm): Issue[] {
  return form.expenses.flatMap((name): Issue[] => {
    const share = (form.repaid[name] ?? "100").trim();
    return validRate(share) && !zero(share) && units(share) <= 1000000n ? [] : [{ step: 2, field: "repaid-" + name, message: "Enter a share above 0 and up to 100. If it is never repaid, switch it off.", short: `Set how much of ${name} is repaid` }];
  });
}
/** Every problem that would be refused, or that would leave pay impossible to calculate later. */
export function checkForm(form: AgreementForm, ctx: CheckContext, clients?: { id: string }[]): Issue[] {
  return [...structureIssues(form, ctx), ...rateIssues(form, clients), ...expenseIssues(form)];
}
export const startInstant = (form: AgreementForm) => form.starts === "date" ? londonInstant(form.startAt) : null;

// ---- Wording ---------------------------------------------------------------
export const currencySign = (currency: string) => currency.toUpperCase() === "GBP" ? "£" : currency.toUpperCase() + " ";
/** Exact stored rate with at least the currency's own decimals: 0.3 reads £0.30, 0.3055 stays £0.3055. */
export function rateText(rate: string, unit: Unit, t: Pick<Terms, "currency" | "currency_exponent">): string {
  if (!validRate(rate)) return "—";
  if (unit === "percent") return plainDecimal(rate.trim()) + "%";
  const [whole, fraction = ""] = plainDecimal(rate.trim()).split("."), shown = fraction.padEnd(t.currency_exponent, "0");
  return currencySign(t.currency) + BigInt(whole).toLocaleString("en-GB") + (shown ? "." + shown : "");
}
/** Mileage that only starts after a set distance. */
const freeMiles = (p: StoredPay) => p.bands?.length === 2 && zero(p.bands[0].rate) && validRate(p.bands[0].up_to ?? "") ? p.bands[0].up_to! : null;
const afterMiles = (p: StoredPay) => `per mile after ${plainDecimal(freeMiles(p)!)} miles`;
export function payText(p: StoredPay, t: Pick<Terms, "currency" | "currency_exponent">): string {
  if (p.bands && freeMiles(p)) return `${rateText(p.bands[1].rate, "mile", t)} ${afterMiles(p)}`;
  if (p.bands) return p.bands.map((b, i) => rateText(b.rate, "mile", t) + (b.up_to === null ? " after" : i ? ` to ${plainDecimal(b.up_to)} miles` : ` for the first ${plainDecimal(b.up_to)} miles`)).join(", ");
  return rateText(p.rate ?? "", p.unit, t) + (p.unit === "percent" ? "" : " " + unitWord(p.unit)) + (p.free_minutes ? ` after the first ${p.free_minutes} minutes` : "");
}
const plainBases = (t: Terms) => t.rules.components.filter(c => isBase(c.kind) && !c.client_id && !c.vehicle_type);
/** The headline as amount + unit pairs, e.g. [£90.00, per day] + [£0.15, per mile]. */
export function headline(t: Terms): { amount: string; unit: string }[] {
  return plainBases(t).map(c => c.bands && freeMiles(c) ? { amount: rateText(c.bands[1].rate, "mile", t), unit: afterMiles(c) } : c.bands
    ? { amount: c.bands.map(b => rateText(b.rate, "mile", t)).join(" / "), unit: "per mile, in bands" }
    : { amount: rateText(c.rate ?? "", c.unit, t), unit: unitWord(c.unit) });
}
export const headlineText = (t: Terms) => headline(t).map(h => h.amount + " " + h.unit).join(" + ") || "No rate";
/** The figure a person must retype before activation. */
export function confirmRate(t: Terms): { rate: string; name: string } {
  const first = plainBases(t)[0];
  if (isFlatPlusMiles(plainBases(t))) return { rate: plainBases(t).find(c => c.kind === "per_job")!.rate ?? "", name: "flat fee" };
  return { rate: first?.bands ? first.bands[0].rate : first?.rate ?? "", name: first?.bands ? "first band rate" : first ? kindNames[first.kind].toLowerCase() : "rate" };
}
export const vatText = (t: Pick<Terms, "vat_mode" | "vat_rate">) => t.vat_mode === "none" ? "None" : plainDecimal(String(t.vat_rate)) + "% " + (t.vat_mode === "inclusive" ? "included" : "added");
export const cycleText = (cycle: string) => cycle === "monthly" ? "Monthly" : "Weekly";
export const abortText = (t: Terms) => t.rules.abort.mode === "fixed" ? rateText(t.rules.abort.rate, "job", t) + (t.rules.abort.stage ? " at collection, nothing if earlier" : " fixed fee") : "Full agreed fee";
export const methodText = (t: Terms) => { const b = plainBases(t); return isFlatPlusMiles(b) ? "Flat fee + mileage" : b.length > 1 ? "Hybrid" : b[0] ? { per_mile: "Per mile", per_job: "Per job", per_day: "Daily rate", hourly: "Hourly rate", retainer: "Retainer" }[b[0].kind as BaseKind] : "None"; };
export function expenseText(t: Terms): string {
  return claimList(t, t.rules.expense_policy.allowed_categories);
}
/** Each category with its share when it is not repaid in full, such as "Fuel, Train 50%". */
const claimList = (t: Terms, names: string[]) => names.map(name => { const share = t.rules.expense_policy.repaid_percent?.[name]; return name + (share ? ` ${plainDecimal(share)}%` : ""); }).join(", ") || "Nothing";
/** null when nothing has to be agreed before the driver spends. */
export const priorApprovalText = (t: Terms) => t.rules.expense_policy.prior_approval?.join(", ") || null;
const scopeText = (c: StoredPay, clientName: (id: string) => string) => [c.client_id ? clientName(c.client_id) : "", c.vehicle_type ? c.vehicle_type : ""].filter(Boolean).join(", ");
const nameOf = (c: StoredPay, t: Terms) => c.kind === "per_job" && isFlatPlusMiles(plainBases(t)) ? "Flat fee" : kindNames[c.kind];
export interface TermRow { key: string; label: string; value: string; off?: boolean }
export function termRows(t: Terms, clientName: (id: string) => string = () => "Customer"): TermRow[] {
  const rows = t.rules.components.map((c, i): TermRow => ({ key: c.kind + i, label: nameOf(c, t) + (scopeText(c, clientName) ? ` (${scopeText(c, clientName)})` : ""), value: payText(c, t) }));
  if (t.rules.components.some(c => DAY_KINDS.includes(c.kind))) rows.push({ key: "part", label: "Part days", value: t.rules.partial_day === "full_day" ? "Full day" : "Approved part" });
  rows.push({ key: "abort", label: "Aborted jobs", value: abortText(t) });
  return rows;
}
export const notIncluded = (t: Terms) => EXTRA_KINDS.filter(k => !t.rules.components.some(c => c.kind === k)).map(k => kindNames[k]);

export interface Change { label: string; before: string | null; after: string | null }
/** Only what differs, matched by pay type and scope, so 0.3 and 0.30 are the same rate. */
export function changesBetween(before: Terms, after: Terms, clientName: (id: string) => string = () => "Customer"): Change[] {
  const map = (t: Terms) => new Map<string, { label: string; value: string }>([
    ...t.rules.components.map(c => [[c.kind, c.client_id?.toLowerCase() ?? "", c.vehicle_type ?? ""].join("|"), { label: nameOf(c, t) + (scopeText(c, clientName) ? ` (${scopeText(c, clientName)})` : ""), value: payText(c, t) }] as const),
    ...(t.rules.components.some(c => DAY_KINDS.includes(c.kind)) ? [["part", { label: "Part days", value: t.rules.partial_day === "full_day" ? "Full day" : "Approved part" }] as const] : []),
    ["abort", { label: "Aborted jobs", value: abortText(t) }], ["cycle", { label: "Settlement cycle", value: cycleText(t.settlement_cycle) }],
    ["vat", { label: "VAT", value: vatText(t) }], ["currency", { label: "Currency", value: `${t.currency}, ${t.currency_exponent} decimals` }],
    ["expenses", { label: "Expenses", value: claimList(t, [...t.rules.expense_policy.allowed_categories].sort((x, y) => x.localeCompare(y))) }],
    ["prior", { label: "Agreed before spending", value: [...t.rules.expense_policy.prior_approval ?? []].sort((x, y) => x.localeCompare(y)).join(", ") || "Nothing" }],
    ["receipt", { label: "Receipts", value: t.rules.expense_policy.receipt_required ? "Required" : "Not required" }],
  ]);
  const a = map(before), b = map(after);
  return [...new Set([...b.keys(), ...a.keys()])].flatMap(key => {
    const x = a.get(key), y = b.get(key);
    return x?.value === y?.value ? [] : [{ label: (y ?? x)!.label, before: x?.value ?? null, after: y?.value ?? null }];
  });
}

// ---- Example earnings ------------------------------------------------------
export interface Try { miles: string; hours: string; wait: string; nights: string; reposition: string; weekend: boolean; bankHoliday: boolean; urgent: boolean; special: string }
export const defaultTry: Try = { miles: "200", hours: "8", wait: "1", nights: "0", reposition: "0", weekend: false, bankHoliday: false, urgent: false, special: "" };
export interface Example { lines: { kind: string; label: string; amount: string }[]; vat: string | null; total: string; totalMinor: string; retainer: string | null }
const plural = (n: string, one: string, many = one + "s") => `${plainDecimal(n)} ${sameRate(n, "1") ? one : many}`;
function lineLabel(kind: string, x: Try, t: Terms): string {
  const only = t.rules.components.filter(c => c.kind === kind), at = only.length === 1 && only[0].rate !== undefined ? " at " + rateText(only[0].rate, only[0].unit, t) : "";
  switch (kind) {
    case "per_mile": {
      const free = only.length === 1 && freeMiles(only[0]);
      if (!free) return plural(x.miles, "mile") + at;
      const over = units(x.miles.trim()) - units(free);
      return over > 0n ? `${plural(fromUnits(over), "mile")} over ${plainDecimal(free)} at ${rateText(only[0].bands![1].rate, "mile", t)}` : `No miles over ${plainDecimal(free)}`;
    }
    case "hourly": return plural(x.hours, "hour") + at;
    case "waiting": return plural(x.wait, "hour") + " waiting" + (only.length === 1 && only[0].free_minutes ? `, first ${only[0].free_minutes} minutes unpaid` : "");
    case "overnight": return plural(x.nights, "night") + " away";
    case "repositioning": return plural(x.reposition, "repositioning mile");
    case "per_job": return isFlatPlusMiles(plainBases(t)) ? "Flat fee" : "1 job";
    case "per_day": return "1 full day";
    case "minimum_job": return "Top-up to the job minimum";
    case "daily_guarantee": return "Top-up to the daily guarantee";
    default: return kindNames[kind as PayKind] ?? kind;
  }
}
/** One job (plus one full day, if paid by the day). null when the rates or quantities are not complete yet. */
export function exampleEarnings(t: Terms, x: Try = defaultTry): Example | null {
  const money = (minor: string | bigint) => formatMinor({ currency: t.currency, currency_exponent: t.currency_exponent, gross_minor: String(minor) });
  const terms: CalculationTerms = { currency: t.currency, currency_exponent: t.currency_exponent, vat_mode: t.vat_mode, vat_rate: String(t.vat_rate) };
  const special = t.rules.components.filter(c => c.client_id || c.vehicle_type)[Number(x.special || -1)];
  const scope = { ...(special?.client_id ? { client_id: special.client_id } : {}), ...(special?.vehicle_type ? { vehicle_type: special.vehicle_type } : {}) };
  const has = (kinds: PayKind[]) => t.rules.components.some(c => kinds.includes(c.kind));
  try {
    const results = [];
    let jobBase = 0n;
    if (has([...JOB_BASES, "waiting", "weekend_uplift", "bank_holiday_uplift", "overnight", "urgent", "repositioning"])) {
      const job = calculateDriverPayV1(t.rules, terms, { event: "segment", ...scope, planned_miles: x.miles, approved_hours: x.hours, approved_wait_hours: x.wait, approved_overnights: x.nights, approved_reposition_miles: x.reposition, weekend: x.weekend, bank_holiday: x.bankHoliday, urgent: x.urgent });
      jobBase = job.lines.filter(l => ["per_mile", "per_job", "hourly", "minimum_job"].includes(l.kind)).reduce((sum, l) => sum + BigInt(l.amount_minor), 0n);
      results.push(job);
    }
    if (has(DAY_KINDS)) results.push(calculateDriverPayV1(t.rules, terms, { event: "day", ...scope, scope_confirmed: true, day_fraction: "1", day_other_base_minor: jobBase.toString() }));
    const pay = t.rules.components.find(c => c.kind === "retainer" && !c.client_id && !c.vehicle_type);
    const retainer = pay ? payText(pay, t) : null;
    if (pay && !validRate(pay.rate ?? "")) return null;
    if (!results.length && !retainer) return null;
    const sum = (key: "gross_minor" | "vat_minor") => results.reduce((n, r) => n + BigInt(r[key]), 0n);
    const flat = isFlatPlusMiles(plainBases(t)), feeFirst = (l: { kind: string }) => flat && l.kind === "per_job" ? 0 : 1;
    const lines = results.flatMap(r => r.lines).sort((a, b) => feeFirst(a) - feeFirst(b)).filter(l => l.amount_minor !== "0" || isBase(l.kind as PayKind)).map(l => ({ kind: l.kind, label: lineLabel(l.kind, x, t), amount: money(l.amount_minor) }));
    return { lines, vat: t.vat_mode === "none" ? null : money(sum("vat_minor")), total: money(sum("gross_minor")), totalMinor: sum("gross_minor").toString(), retainer };
  } catch { return null; }
}
/** Short description of the example, for the phone earnings bar. */
export function tryText(t: Terms, x: Try): string {
  const has = (k: PayKind) => t.rules.components.some(c => c.kind === k);
  const parts = [has("per_day") || has("daily_guarantee") ? "1 full day" : "", has("per_mile") ? plural(x.miles, "mile") : "", has("hourly") ? plural(x.hours, "hour") : "", has("per_job") && !has("per_mile") ? "1 job" : "", has("waiting") && !zero(x.wait) ? plural(x.wait, "hour") + " waiting" : ""];
  return parts.filter(Boolean).join(", ") || "Example job";
}
/** Example table for the review step: by distance, else by hours. Empty when neither applies. */
export function exampleTable(t: Terms): { label: string; total: string; minor: string; note: string | null }[] {
  const has = (k: PayKind) => plainBases(t).some(c => c.kind === k), quiet: Try = { ...defaultTry, wait: "0" };
  const mile = plainBases(t).find(c => c.kind === "per_mile"), free = mile && freeMiles(mile);
  // A distance on each side of the point where mileage starts shows the rule at work.
  const miles = free ? [...new Set([free, bump(free, "5", true), "100", "200", "300"])].sort((a, b) => Number(a) - Number(b)).map(plainDecimal) : ["50", "100", "200", "300"];
  const rows: [string, Try][] = has("per_mile") ? miles.map(miles => [miles + " miles", { ...quiet, miles }]) : has("hourly") ? ["4", "8", "10"].map(hours => [hours + " hours", { ...quiet, hours }]) : [];
  return rows.flatMap(([label, x]) => {
    const e = exampleEarnings(t, x);
    if (!e) return [];
    const top = e.lines.find(l => l.kind === "minimum_job" || l.kind === "daily_guarantee");
    return [{ label, total: e.total, minor: e.totalMinor, note: top ? `Includes ${top.amount} to reach the ${top.kind === "minimum_job" ? "job minimum" : "daily guarantee"}` : null }];
  });
}

// ---- Rate calculator -------------------------------------------------------
export interface RealJob { id: string; from: string; to: string; miles: string }
/** Pay that depends only on the job and its distance, so past jobs can be priced from their miles alone. */
export const pricesByMiles = (t: Terms) => plainBases(t).length > 0 && plainBases(t).every(c => c.kind === "per_mile" || c.kind === "per_job") && !t.rules.components.some(c => c.kind === "daily_guarantee");
/** Standard pay for one distance, with no waiting, premiums or special rates. */
export const payForMiles = (t: Terms, miles: string) => exampleEarnings(t, { ...defaultTry, wait: "0", miles });
/** Up to "count" jobs spread evenly from the shortest to the longest. */
export function spread(jobs: RealJob[], count: number): RealJob[] {
  const sorted = [...jobs].sort((a, b) => Number(a.miles) - Number(b.miles));
  return sorted.length <= count ? sorted : Array.from({ length: count }, (_, i) => sorted[Math.round(i * (sorted.length - 1) / (count - 1))]);
}
/** Total for every job, and the average per mile. null when any job cannot be priced. */
export function totalFor(t: Terms, jobs: RealJob[]): { total: string; perMile: string } | null {
  const pays = jobs.map(j => payForMiles(t, j.miles)), miles = jobs.reduce((n, j) => n + units(j.miles), 0n);
  if (!miles || pays.some(p => !p)) return null;
  const minor = pays.reduce((n, p) => n + BigInt(p!.totalMinor), 0n), money = (m: bigint) => formatMinor({ currency: t.currency, currency_exponent: t.currency_exponent, gross_minor: String(m) });
  return { total: money(minor), perMile: money((minor * 10000n * 2n + miles) / (2n * miles)) };
}

// ---- Signed agreement reference --------------------------------------------
/** One reference per driver and version. Version numbers are never reused, so neither is this. */
export const agreementReference = (driverId: string, version: number) => `AGR-${driverId.replace(/-/g, "").slice(0, 6).toUpperCase()}-V${version}`;
/** Fills a blank reference, and renumbers one that was filled in for an earlier version. A typed reference is kept. */
export function fillReference(form: AgreementForm, driverId: string, version: number): AgreementForm {
  const mine = agreementReference(driverId, 0).slice(0, -1), old = form.reference.trim();
  return !old || (old.startsWith(mine) && /^\d+$/.test(old.slice(mine.length))) ? { ...form, reference: agreementReference(driverId, version) } : form;
}

export const expenseChoices = (form: AgreementForm) => [...expenseCategoryOptions(form.expenses), ...form.expenses.filter(x => !(EXPENSE_CATEGORIES as readonly string[]).includes(x))];
