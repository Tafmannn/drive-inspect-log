import { AgreementHelp } from "../../AgreementHelp";
import { useState, type ReactNode } from "react";
import { Ban, BedDouble, Building2, BusFront, CalendarClock, CalendarDays, Car, CarTaxiFront, CheckCircle2, CircleParking, Clock3, CloudFog, Droplets, Fuel, Hourglass, Layers, LockKeyhole, MapPinned, Milestone, MoonStar, MoreHorizontal, PartyPopper, Plus, PoundSterling, ReceiptText, RotateCw, Route, ShieldCheck, TrainFront, TrainFrontTunnel, Utensils, Wallet, Wrench, Zap, type LucideIcon as Icon } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { BASE_KINDS, chooseMethod, currencySign, DAY_KINDS, defaultTry, emptyPay, exampleEarnings, expenseChoices, EXTRA_KINDS, fieldId, headlineText, issueFor, kindNames, londonInstant, payText, plainDecimal, rateText, toRules, toTerms, ukDateTime, ukLongDate, unitChoices, validRate,
  type AgreementForm, type BaseKind, type ExtraKind, type Issue, type Method, type Pay, type PayKind, type Special, type Terms, type Unit } from "../../agreementModel";
import { BACKDATE_DAYS, earliestStart, neighbours, nextStarts, pastStarts, specialKinds, type LockContext, type Locks } from "../../agreementLocks";
import { Card, ErrorText, LockText, Pill, RateInput, Segmented, Sheet } from "./AgreementUi";

export type StepProps = { form: AgreementForm; change: (next: AgreementForm) => void; issues: Issue[]; locks: Locks };
const methods: [Exclude<Method, "">, Icon, string, string][] = [["flat", MapPinned, "Flat fee + mileage", "A set fee covers the first miles, then a rate for each mile after"], ["per_mile", Route, "Per mile", "Paid on planned miles"], ["per_job", Car, "Per job", "One fee for each job"], ["per_day", CalendarDays, "Daily rate", "One fee for each day"],
  ["hourly", Clock3, "Hourly rate", "Approved hours worked"], ["retainer", Wallet, "Retainer", "Fixed weekly or monthly"], ["hybrid", Layers, "Hybrid", "Combine two or more"]];

function startNote(at: string | null, context: LockContext): string {
  const when = at ? ukDateTime(at) + " UK time. " : "UK time. ";
  if (!at || new Date(at) > context.now) return when + "Applies to jobs assigned from this date. Choose a past date to cover finished jobs.";
  const { after } = neighbours(context, at);
  return when + (after ? `Covers finished jobs collected from then until version ${after.version} starts, ${ukDateTime(after.start)}.` : "Covers finished jobs collected from then, and new jobs from now on.");
}
type StartProps = Readonly<{ form: AgreementForm; patch: (next: Partial<AgreementForm>) => void; error?: string; context: LockContext }>;
function StartInput({ form, patch, error, rule, context }: StartProps & Readonly<{ rule: Locks["start"] }>) {
  const id = fieldId("startAt"), bad = !!error, firstDay = new Date(context.now.getTime() - (BACKDATE_DAYS - 1) * 86400000).toISOString().slice(0, 10);
  if (!rule) return <Input id={id} type="datetime-local" min={firstDay + "T00:00"} value={form.startAt} aria-invalid={bad} onChange={e => patch({ startAt: e.target.value })}/>;
  if (rule.needs.length === 1 && rule.needs[0] === "day") return <Input id={id} type="date" min={firstDay} value={form.startAt.slice(0, 10)} aria-invalid={bad} onChange={e => patch({ startAt: e.target.value && e.target.value + "T00:00" })}/>;
  const upcoming = nextStarts(rule.needs, earliestStart(context), 12), earlier = pastStarts(rule.needs, context.now, 26), option = (c: string) => <option key={c} value={c}>{ukLongDate(londonInstant(c)!)}</option>;
  return <select id={id} value={[...upcoming, ...earlier].includes(form.startAt) ? form.startAt : ""} aria-invalid={bad} onChange={e => patch({ startAt: e.target.value })}><option value="">Choose a start date</option><optgroup label="Upcoming">{upcoming.map(option)}</optgroup><optgroup label="Past">{earlier.map(option)}</optgroup></select>;
}
function StartField({ startNow, ...props }: StartProps & Readonly<{ rule: Locks["start"]; startNow: string | null }>) {
  const { form, patch, error, rule, context } = props;
  return <><Segmented label="Starts" value={form.starts} options={[["now", "On activation"], ["date", "On a date"]]} locked={startNow && rule ? { option: "now", reason: rule.text } : null} onChange={starts => patch({ starts })}/>
    {form.starts === "date" ? <div className="ag-field"><label className="ag-field"><span>{rule ? "Start date" : "Start date and time"}</span><StartInput {...props}/></label>{error ? <ErrorText>{error}</ErrorText> : <small>{startNote(londonInstant(form.startAt), context)}</small>}</div>
      : <div className="ag-field"><p className="ag-say ag-self">Starts the moment you activate it. It cannot be cancelled after that.</p>{error && <ErrorText>{error}</ErrorText>}</div>}</>;
}
export function StructureStep({ form, change, issues, locks, context }: StepProps & { context: LockContext }) {
  const [currencyOpen, setCurrencyOpen] = useState(form.currency !== "GBP" || form.exponent !== 2);
  const patch = (next: Partial<AgreementForm>) => change({ ...form, ...next }), currencyError = issueFor(issues, "currency"), vatError = issueFor(issues, "vatRate"), methodError = issueFor(issues, "method");
  return <><Card title="How is this driver paid?" action={<AgreementHelp topic="method"/>}><div className="ag-kinds" id={fieldId("method")} tabIndex={-1} role="group" aria-label="How is this driver paid?">{methods.map(([key, I, name, text]) =>
      <button type="button" key={key} aria-pressed={form.method === key} onClick={() => change(chooseMethod(form, key))}><I aria-hidden="true"/><strong>{name}</strong><p>{text}</p>{form.method === key && <CheckCircle2 aria-hidden="true" className="tick"/>}</button>)}</div>{methodError && <ErrorText>{methodError}</ErrorText>}</Card>
    <Card title="Payment terms" action={<AgreementHelp topic="terms"/>}><div className="ag-form"><Segmented label="Settlement cycle" value={form.cycle} options={[["weekly", "Weekly"], ["monthly", "Monthly"]]} onChange={cycle => patch({ cycle })}/>
      <Segmented label="VAT" value={form.vat} options={[["none", "None"], ["exclusive", "Added"], ["inclusive", "Included"]]} onChange={vat => patch({ vat })}/>
      {form.vat !== "none" && <div className="ag-field"><span aria-hidden="true">VAT rate</span><div className="ag-inline full" data-bad={vatError ? true : undefined}><input id={fieldId("vatRate")} aria-label="VAT rate" aria-invalid={!!vatError} inputMode="decimal" value={form.vatRate} onChange={e => patch({ vatRate: e.target.value })}/><em>%</em></div>{vatError && <ErrorText>{vatError}</ErrorText>}</div>}
      <StartField form={form} patch={patch} error={issueFor(issues, "startAt")} rule={locks.start} startNow={locks.startNow} context={context}/></div>
      <div className="ag-link"><span>Currency: {form.currency.toUpperCase() || "not set"}{form.currency.toUpperCase() === "GBP" ? " (£)" : `, ${form.exponent} decimals`}</span><button type="button" aria-expanded={currencyOpen} onClick={() => setCurrencyOpen(!currencyOpen)}>{currencyOpen ? "Close" : "Change"}</button></div>
      {(currencyOpen || currencyError) && <div className="ag-form ag-top"><label className="ag-field"><span>Currency code</span><Input id={fieldId("currency")} maxLength={3} value={form.currency} aria-invalid={!!currencyError} onChange={e => patch({ currency: e.target.value.toUpperCase() })}/></label>
        <label className="ag-field"><span>Decimal places</span><select value={form.exponent} disabled={form.currency.toUpperCase() === "GBP"} onChange={e => patch({ exponent: Number(e.target.value) })}>{[0, 1, 2, 3, 4].map(n => <option key={n}>{n}</option>)}</select>{form.currency.toUpperCase() === "GBP" && <small>Always 2 for GBP</small>}</label>{currencyError && <ErrorText>{currencyError}</ErrorText>}</div>}
    </Card></>;
}

// ---- Rates -----------------------------------------------------------------
function Bands({ pay, onChange, field, issues, currency }: { pay: Pay; onChange: (p: Pay) => void; field: string; issues: Issue[]; currency: string }) {
  const set = (i: number, change: Partial<Pay["bands"][number]>) => onChange({ ...pay, bands: pay.bands.map((b, n) => n === i ? { ...b, ...change } : b) }), sign = currencySign(currency);
  return <><div className="ag-bandrow head" aria-hidden="true"><span>Miles in each job</span><span>Rate per mile</span></div>{pay.bands.map((b, i) => {
    const last = i === pay.bands.length - 1, a = issueFor(issues, `${field}-upto-${i}`), r = issueFor(issues, `${field}-band-${i}`);
    return <div className="ag-bandrow" key={i}>{last ? <span>Every mile after</span> : <label><span>{i ? "Up to" : "First"}</span><Input id={fieldId(`${field}-upto-${i}`)} inputMode="decimal" aria-label={`Band ${i + 1} ends at, miles`} aria-invalid={!!a} value={b.upTo} onChange={e => set(i, { upTo: e.target.value })}/></label>}
      <label>{sign}<Input id={fieldId(`${field}-band-${i}`)} inputMode="decimal" aria-label={last ? "Rate after the last band" : `Band ${i + 1} rate per mile`} aria-invalid={!!r} value={b.rate} onChange={e => set(i, { rate: e.target.value })}/></label>
      {(a || r) && <ErrorText>{a ?? r}</ErrorText>}</div>; })}
    <div className="ag-two"><Button type="button" variant="outline" disabled={pay.bands.length >= 30} onClick={() => onChange({ ...pay, bands: [...pay.bands.slice(0, -1), { upTo: "", rate: "" }, pay.bands[pay.bands.length - 1]] })}><Plus/>Add a band</Button>
      <Button type="button" variant="outline" disabled={pay.bands.length <= 2} onClick={() => onChange({ ...pay, bands: [...pay.bands.slice(0, -2), pay.bands[pay.bands.length - 1]] })}>Remove last</Button></div></>;
}
const unitNames: Partial<Record<Unit, string>> = { mile: "One rate", graduated_miles: "Rate bands", percent: "Percentage", job: "Fixed amount", week: "Weekly", month: "Monthly" };
/** Unit choice plus the amount (or bands) for any pay type. */
function PayEditor({ pay, onChange, field, issues, currency, name, big, percentLock }: { percentLock?: string | null; pay: Pay; onChange: (p: Pay) => void; field: string; issues: Issue[]; currency: string; name: string; big?: boolean }) {
  const choices = unitChoices[pay.kind];
  return <>{choices.length > 1 && <Segmented label={pay.kind === "retainer" ? "Paid" : pay.kind === "per_mile" ? "Rate type" : name + " type"} value={pay.unit} options={choices.map(u => [u, unitNames[u] ?? u])} locked={percentLock && choices.includes("percent") ? { option: "percent", reason: percentLock } : null} onChange={unit => onChange({ ...pay, unit })}/>}
    {pay.unit === "graduated_miles" ? <Bands pay={pay} onChange={onChange} field={field} issues={issues} currency={currency}/> : <RateInput big={big} label={name} value={pay.rate} unit={pay.unit} currency={currency} field={field} error={issueFor(issues, field)} onChange={rate => onChange({ ...pay, rate })}/>}
    {pay.kind === "waiting" && <FreeWaiting pay={pay} onChange={onChange} field={field} error={issueFor(issues, field + "-free")}/>}</>;
}
function FreeWaiting({ pay, onChange, field, error }: { pay: Pay; onChange: (p: Pay) => void; field: string; error?: string }) {
  const id = fieldId(field + "-free");
  return <div className="ag-field ag-top"><span aria-hidden="true">Unpaid at the start</span><div className="ag-inline full" data-bad={error ? true : undefined}><input id={id} aria-label="Unpaid waiting minutes" aria-invalid={!!error} aria-describedby={id + "-text"} inputMode="numeric" autoComplete="off" placeholder="0" value={pay.freeMinutes ?? ""} onChange={e => onChange({ ...pay, freeMinutes: e.target.value })}/><em>minutes</em></div>
    {error ? <ErrorText id={id + "-text"}>{error}</ErrorText> : <small id={id + "-text"}>Staff record the full wait. Axentra takes these minutes off each job. Leave blank to pay from the first minute.</small>}</div>;
}
const extras: Record<ExtraKind, [Icon, string]> = { minimum_job: [ShieldCheck, "Tops up short jobs"], waiting: [Hourglass, "Approved waiting only"], weekend_uplift: [CalendarDays, "% or fixed amount"], bank_holiday_uplift: [PartyPopper, "% or fixed amount"],
  overnight: [MoonStar, "For each night away"], urgent: [Zap, "% or fixed amount"], repositioning: [RotateCw, "Approved miles between jobs"], daily_guarantee: [CalendarClock, "Tops up quiet days"] };
const partDays: [AgreementForm["partialDay"], string][] = [["full_day", "Pay the full day"], ["approved_fraction", "Pay the approved part"]];

/** Flat fee for the first miles, then a rate per mile. Stored as a job rate plus mileage whose first band pays nothing. */
function FlatCard({ form, change, issues, previous }: Omit<StepProps, "locks"> & { previous?: string }) {
  const fee = form.bases.find(b => b.kind === "per_job")!, mile = form.bases.find(b => b.kind === "per_mile")!, [covered, after] = mile.bands, milesError = issueFor(issues, "per_mile-upto-0");
  const set = (pay: Pay) => change({ ...form, bases: form.bases.map(b => b.kind === pay.kind ? pay : b) });
  return <Card icon={PoundSterling} title="Flat fee + mileage" action={<AgreementHelp topic="mileage"/>}><RateInput big label="Flat fee" value={fee.rate} unit="job" currency={form.currency} field="per_job" error={issueFor(issues, "per_job")} onChange={rate => set({ ...fee, rate })}/>
    <div className="ag-form ag-top"><div className="ag-field"><span aria-hidden="true">Covers the first</span><div className="ag-inline full" data-bad={milesError ? true : undefined}><input id={fieldId("per_mile-upto-0")} aria-label="Miles covered by the flat fee" aria-invalid={!!milesError} inputMode="decimal" autoComplete="off" placeholder="0" value={covered.upTo} onChange={e => set({ ...mile, bands: [{ ...covered, upTo: e.target.value }, after] })}/><em>miles</em></div>{milesError && <ErrorText>{milesError}</ErrorText>}</div>
      <div className="ag-field"><span aria-hidden="true">Then, for each mile after</span><RateInput label="Rate for each mile after" value={after.rate} unit="mile" currency={form.currency} field="per_mile-band-1" error={issueFor(issues, "per_mile-band-1")} onChange={rate => set({ ...mile, bands: [covered, { ...after, rate }] })}/></div></div>
    {validRate(fee.rate) && validRate(covered.upTo) && validRate(after.rate) && <p className="ag-say ag-top">Jobs up to {plainDecimal(covered.upTo.trim())} miles pay <b>{rateText(fee.rate, "job", toTerms(form))}</b>. Longer jobs pay that plus <b>{rateText(after.rate, "mile", toTerms(form))}</b> for each mile over {plainDecimal(covered.upTo.trim())}.</p>}{previous && <p className="ag-was">{previous}</p>}</Card>;
}
function BaseCard({ form, change, issues, previous, locks }: StepProps & { previous?: string }) {
  const hybrid = form.method === "hybrid", setBase = (pay: Pay) => change({ ...form, bases: form.bases.map(b => b.kind === pay.kind ? pay : b) }), left = BASE_KINDS.filter(k => !form.bases.some(b => b.kind === k)), error = issueFor(issues, "method");
  const part = (kind: PayKind) => kind === "per_day" && <Segmented label="Part days" value={form.partialDay} options={partDays} onChange={partialDay => change({ ...form, partialDay })}/>;
  if (form.method === "flat") return <FlatCard form={form} change={change} issues={issues} previous={previous}/>;
  if (!hybrid) { const pay = form.bases[0]; if (!pay) return null; return <Card icon={PoundSterling} title={kindNames[pay.kind]}><PayEditor big pay={pay} onChange={setBase} field={pay.kind} issues={issues} currency={form.currency} name={kindNames[pay.kind]}/>{previous && <p className="ag-was">{previous}</p>}{pay.kind === "per_day" && <div className="ag-top">{part(pay.kind)}</div>}</Card>; }
  return <Card icon={Layers} title="Hybrid pay" action={<AgreementHelp topic="hybrid"/>} hint="These are added together">{form.bases.map((pay, i) => <div key={pay.kind}>{i > 0 && <hr/>}<div className="ag-part"><strong>{kindNames[pay.kind]}</strong><button type="button" className="ag-edit" aria-label={"Remove " + kindNames[pay.kind].toLowerCase()} disabled={!!locks.removeBase} onClick={() => change({ ...form, bases: form.bases.filter(b => b.kind !== pay.kind) })}>Remove</button></div>
      <PayEditor big pay={pay} onChange={setBase} field={pay.kind} issues={issues} currency={form.currency} name={kindNames[pay.kind]}/>{part(pay.kind)}</div>)}
    {locks.removeBase && <LockText>{locks.removeBase}</LockText>}{!!left.length && <label className="ag-field ag-top"><span>Add another pay type</span><select value="" onChange={e => { if (e.target.value) change({ ...form, bases: [...form.bases, emptyPay(e.target.value as BaseKind)] }); }}><option value="">Choose a pay type</option>{left.map(k => <option key={k} value={k}>{kindNames[k]}</option>)}</select></label>}
    {previous && <p className="ag-was">{previous}</p>}{error && <ErrorText>{error}</ErrorText>}</Card>;
}
/** Not a clash, but worth knowing before both are switched on. */
function extraNote(form: AgreementForm, kind: ExtraKind): string | null {
  if (kind === "waiting" && form.bases.some(b => b.kind === "hourly")) return "Approve waiting separately from hours worked, or the same time is paid twice.";
  if (kind === "minimum_job" && form.bases.some(b => b.kind === "per_mile")) return "Short jobs are raised to this amount. Mileage is not added on top of it. For a fee plus mileage, choose Flat fee + mileage in Structure.";
  if (kind === "bank_holiday_uplift" && form.extras.weekend_uplift) return "On a weekend bank holiday, only the higher premium is paid.";
  return null;
}
function ExtrasCard({ form, change, issues, locks }: StepProps) {
  const on = EXTRA_KINDS.filter(k => form.extras[k]), [open, setOpen] = useState(form.method !== "hybrid" || on.length > 0);
  const set = (kind: ExtraKind, pay?: Pay) => { const next = { ...form.extras }; if (pay) next[kind] = pay; else delete next[kind]; change({ ...form, extras: next }); };
  if (!open) return <Card icon={Plus} title="Extra pay" hint="None switched on" action={<button type="button" className="ag-edit" onClick={() => setOpen(true)}>Show all 8</button>}><p className="ag-say">Minimum job, waiting, weekend, bank holiday, overnight, urgent, repositioning and daily guarantee.</p></Card>;
  return <Card icon={Plus} title="Extra pay" hint="Switch on only what is in the signed agreement"><div className="ag-list">{EXTRA_KINDS.map(kind => { const [I, text] = extras[kind], pay = form.extras[kind], reason = locks.extras[kind], note = pay && extraNote(form, kind);
    return <div key={kind} data-on={pay ? true : undefined} data-locked={reason ? true : undefined}>{reason ? <LockKeyhole aria-hidden="true"/> : <I aria-hidden="true"/>}<div><strong>{kindNames[kind]}</strong><p id={fieldId(kind + "-text")}>{reason ?? (locks.percent && unitChoices[kind].includes("percent") ? "Fixed amount" : text)}</p></div><Switch checked={!!pay} disabled={!!reason && !pay} aria-label={kindNames[kind]} aria-describedby={fieldId(kind + "-text")} onCheckedChange={checked => set(kind, checked ? freshPay(kind, locks) : undefined)}/>
      {pay && <div className="ag-sub-edit"><PayEditor pay={pay} onChange={next => set(kind, next)} field={kind} issues={issues} currency={form.currency} name={kindNames[kind] + " amount"} percentLock={locks.percent}/>{note && <p className="ag-was">{note}</p>}
        {kind === "daily_guarantee" && !form.bases.some(b => b.kind === "per_day") && <Segmented label="Part days" value={form.partialDay} options={partDays} onChange={partialDay => change({ ...form, partialDay })}/>}</div>}</div>; })}</div></Card>;
}
/** A special mileage rate keeps the miles the flat fee already covers, so they are not paid twice. Special waiting keeps the unpaid minutes. */
const freshSpecial = (form: AgreementForm, kind: PayKind, locks: Locks): Pay => form.method === "flat" && kind === "per_mile" ? { ...emptyPay(kind, "graduated_miles"), bands: [{ ...form.bases.find(b => b.kind === kind)!.bands[0] }, { upTo: "", rate: "" }] } : { ...freshPay(kind, locks), ...(form.extras[kind as ExtraKind]?.freeMinutes ? { freeMinutes: form.extras[kind as ExtraKind]!.freeMinutes } : {}) };
const freshPay = (kind: PayKind, locks: Locks): Pay => emptyPay(kind, locks.percent && unitChoices[kind].includes("percent") ? "job" : undefined);
function SpecialSheet({ form, locks, value, clients, onSave, onRemove, onClose }: { form: AgreementForm; locks: Locks; value: Special; clients: { id: string; name: string }[]; onSave: (s: Special) => void; onRemove?: () => void; onClose: () => void }) {
  const [draft, setDraft] = useState(value), kinds = specialKinds(form, locks, EXTRA_KINDS);
  const shown = kinds.includes(draft.kind) ? kinds : [draft.kind, ...kinds];
  return <Sheet open onClose={onClose} title={onRemove ? "Edit special rate" : "Add a special rate"} description="This replaces the standard rate for matching jobs. It is never added to it."><label className="ag-field"><span>Customer</span><select value={draft.client} onChange={e => setDraft({ ...draft, client: e.target.value })}><option value="">Any customer</option>{draft.client && !clients.some(c => c.id === draft.client) && <option value={draft.client}>Customer not available</option>}{clients.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>
    <label className="ag-field"><span>Vehicle type</span><Input maxLength={100} placeholder="Any vehicle" value={draft.vehicle} onChange={e => setDraft({ ...draft, vehicle: e.target.value })}/><small>Match the vehicle type used on the job, such as van.</small></label>
    <label className="ag-field"><span>Applies to</span><select value={draft.kind} onChange={e => setDraft({ ...freshSpecial(form, e.target.value as PayKind, locks), id: draft.id, client: draft.client, vehicle: draft.vehicle })}>{shown.map(k => <option key={k} value={k}>{kindNames[k]}</option>)}</select>{form.bases.some(b => b.kind === "retainer") && <small>A retainer cannot change by customer, because it covers the whole week or month.</small>}{DAY_KINDS.includes(draft.kind) && <small>Daily pay is held on any day that mixes this with another customer or vehicle type.</small>}</label>
    <div><PayEditor pay={draft} onChange={p => setDraft({ ...draft, ...p })} field="special-editor" issues={[]} currency={form.currency} name="Special rate" percentLock={locks.percent}/></div>
    <Button type="button" className="w-full" disabled={!draft.client && !draft.vehicle.trim()} onClick={() => onSave(draft)}>Save special rate</Button>{onRemove ? <Button type="button" variant="outline" className="w-full ag-danger" onClick={onRemove}>Remove special rate</Button> : <Button type="button" variant="outline" className="w-full" onClick={onClose}>Go back</Button>}</Sheet>;
}
function SpecialsCard({ form, change, issues, locks, clients, clientName, terms }: StepProps & { clients: { id: string; name: string }[]; clientName: (id: string) => string; terms: Terms }) {
  const [edit, setEdit] = useState<{ value: Special; isNew: boolean } | null>(null), save = (specials: Special[]) => { change({ ...form, specials }); setEdit(null); };
  const who = (s: Special) => s.client ? clientName(s.client) : "Any customer", first = form.specials.find(s => s.kind === "per_mile");
  const quiet = { ...defaultTry, wait: "0" }, standard = first && exampleEarnings(terms, quiet), special = first && exampleEarnings(terms, { ...quiet, special: String(form.specials.indexOf(first)) });
  return <Card icon={Building2} title="Customer or vehicle rates" hint={form.specials.length ? "Replaces the standard rate, never added to it" : "Use a different rate for a customer or vehicle type"}>
    <div className="ag-specs">{form.specials.map(s => { const error = issueFor(issues, "special-" + s.id) ?? issues.find(i => i.field.startsWith("special-" + s.id + "-"))?.message; return <div key={s.id}><div className="ag-spec" data-bad={error ? true : undefined}><div><strong>{who(s)}</strong><p>{[kindNames[s.kind], s.vehicle.trim() || "all vehicle types"].join(", ")}</p></div><b>{payText(toRules({ ...form, bases: [], extras: {}, specials: [s] }).components[0], terms)}</b>
      <button type="button" className="ag-edit" id={fieldId("special-" + s.id)} aria-label={"Edit special rate for " + who(s)} onClick={() => setEdit({ value: s, isNew: false })}>Edit</button></div>{error && <ErrorText>{error}</ErrorText>}</div>; })}</div>
    {standard && special && <p className="ag-say ag-top">A 200-mile job pays <b>{special.total}</b> for {first.client ? clientName(first.client) : "a " + first.vehicle.trim()} and <b>{standard.total}</b> at the standard rate.</p>}
    <Button type="button" variant="outline" className="w-full mt-3" disabled={!form.bases.length || form.specials.length >= 80} onClick={() => setEdit({ value: { ...freshSpecial(form, specialKinds(form, locks, EXTRA_KINDS)[0], locks), id: crypto.randomUUID(), client: "", vehicle: "" }, isNew: true })}><Plus/>Add a special rate</Button>
    {edit && <SpecialSheet form={form} locks={locks} value={edit.value} clients={clients} onClose={() => setEdit(null)} onSave={s => save(edit.isNew ? [...form.specials, s] : form.specials.map(x => x.id === s.id ? s : x))} onRemove={edit.isNew ? undefined : () => save(form.specials.filter(x => x.id !== edit.value.id))}/>}</Card>;
}
export function RatesStep(props: StepProps & { clients: { id: string; name: string }[]; clientName: (id: string) => string; previous?: { version: number; terms: Terms }; calculator?: ReactNode }) {
  const { form, change, issues, locks, previous } = props, abortError = issueFor(issues, "abort");
  return <><BaseCard {...props} previous={previous && `Version ${previous.version} pays ${headlineText(previous.terms)}`}/>{props.calculator}<ExtrasCard {...props}/>
    <Card icon={Ban} title="Aborted jobs" action={<AgreementHelp topic="abort"/>}><div id={fieldId("abort")} tabIndex={-1}><Segmented label="Driver is paid" value={form.abortMode} options={[["full_agreed", "Full agreed fee"], ["fixed", "Fixed fee"]]} locked={locks.fullAbort ? { option: "full_agreed", reason: locks.fullAbort } : null} onChange={abortMode => change({ ...form, abortMode })}/></div>
      {form.abortMode === "fixed" ? <div className="ag-top"><RateInput big label="Fixed fee for aborted jobs" value={form.abortRate} unit="job" currency={form.currency} field="abort-rate" error={abortError} onChange={abortRate => change({ ...form, abortRate })}/><p className="ag-was">{locks.fullAbort ? "Required. " : ""}Enter 0 if aborted jobs are not paid.</p>
        <div className="ag-top"><Segmented label="The fee is paid when" value={form.abortStage} options={[["any", "Any job is aborted"], ["collection", "Driver reached collection"]]} onChange={abortStage => change({ ...form, abortStage })}/>{form.abortStage === "collection" && <p className="ag-was">A job aborted before the driver reaches collection pays nothing. Staff confirm this when they review the job.</p>}</div></div>
        : abortError && <ErrorText>{abortError}</ErrorText>}</Card>
    <SpecialsCard {...props} terms={toTerms(form)}/></>;
}

// ---- Expenses --------------------------------------------------------------
const expenseIcons: Record<string, Icon> = { "Fuel": Fuel, "Tolls": Milestone, "Parking": CircleParking, "Congestion/ULEZ/CAZ": CloudFog, "Car Wash / Valet": Droplets, "Maintenance / Tyres": Wrench, "Accommodation": BedDouble, "Food & Drink": Utensils, "Public Transport": TrainFront, "Train": TrainFront, "Coach": BusFront, "Bus / Underground": TrainFrontTunnel, "Taxi": CarTaxiFront };
function ClaimTerms({ name, form, change, error }: { name: string; form: AgreementForm; change: (next: AgreementForm) => void; error?: string }) {
  const id = fieldId("repaid-" + name), agreed = form.priorApproval.includes(name);
  return <div className="ag-claim"><div className="ag-inline" data-bad={error ? true : undefined}><span aria-hidden="true">Repay</span><input id={id} aria-label={`${name}, share repaid`} aria-invalid={!!error} aria-describedby={error ? id + "-error" : undefined} inputMode="decimal" autoComplete="off" value={form.repaid[name] ?? "100"} onChange={e => change({ ...form, repaid: { ...form.repaid, [name]: e.target.value } })}/><em>%</em></div>
    <label><Switch aria-label={`${name}, must be agreed first`} checked={agreed} onCheckedChange={on => change({ ...form, priorApproval: on ? [...form.priorApproval, name] : form.priorApproval.filter(x => x !== name) })}/><span>Agree first</span></label>{error && <ErrorText id={id + "-error"}>{error}</ErrorText>}</div>;
}
export function ExpensesStep({ form, change, issues }: StepProps) {
  const choices = expenseChoices(form);
  return <><Card title="What can this driver claim back?" hint={`${form.expenses.length} of ${choices.length} selected`}><div className="ag-cats">{choices.map(name => { const I = expenseIcons[name] ?? MoreHorizontal, on = form.expenses.includes(name);
      return <div key={name}><label data-on={on || undefined}><I aria-hidden="true"/><span>{name}</span><Checkbox aria-label={name} checked={on} onCheckedChange={checked => change({ ...form, expenses: checked ? [...form.expenses, name] : form.expenses.filter(x => x !== name) })}/></label>{on && <ClaimTerms name={name} form={form} change={change} error={issueFor(issues, "repaid-" + name)}/>}</div>; })}</div>
      <Button type="button" variant="outline" onClick={()=>change({...form,
        expenses:[...new Set([...form.expenses.filter(n=>!["Bus / Underground","Public Transport"].includes(n)),"Train","Tolls"])],
        repaid:{...form.repaid,Train:"50"},priorApproval:[...new Set([...form.priorApproval,"Tolls"])],receipt:true
      })}>Use 50% train fares and pre-agreed tolls</Button>
      <p className="ag-was">This draft option requires receipts and excludes buses, Underground and unclassified public transport. Check fuel terms for each client.</p>
      <p className="ag-was">Anything not ticked is not repaid. Agree first means the driver needs a yes from your team before spending.</p></Card>
    <Card title="Claim rules" action={<AgreementHelp topic="claims"/>}><div className="ag-list"><div><ReceiptText aria-hidden="true"/><div><strong>Receipt required</strong><p>{form.expenses.length ? "Claims without one cannot be approved" : "Choose an expense first"}</p></div><Switch aria-label="Receipt required" disabled={!form.expenses.length} checked={form.receipt} onCheckedChange={receipt => change({ ...form, receipt })}/></div>
      <div><LockKeyhole aria-hidden="true"/><div><strong>Admin approval</strong><p>Every claim is checked before it is paid</p></div><Pill tone="quiet">Always on</Pill></div></div></Card></>;
}
