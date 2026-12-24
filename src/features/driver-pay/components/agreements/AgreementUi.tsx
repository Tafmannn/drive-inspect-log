import { useId, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Calculator, CircleAlert, LockKeyhole, type LucideIcon } from "lucide-react";
import { Input } from "@/components/ui/input";
import { currencySign, exampleEarnings, fieldId, tryText, unitWord, validRate, type Issue, type Terms, type Try, type Unit } from "../../agreementModel";

export function Card({ icon: I, title, hint, action, children, className = "" }: { icon?: LucideIcon; title?: string; hint?: string; action?: ReactNode; children?: ReactNode; className?: string }) {
  return <section className={"ag-card " + className}>{title && <header>{I && <I aria-hidden/>}<div><h2>{title}</h2>{hint && <p>{hint}</p>}</div>{action}</header>}{children}</section>;
}
export const Row = ({ k, v, off }: { k: string; v: ReactNode; off?: boolean }) => <div className="ag-row"><dt>{k}</dt><dd data-off={off || undefined}>{v}</dd></div>;
export const Pill = ({ tone, children }: { tone: "good" | "info" | "quiet" | "risk"; children: ReactNode }) => <span className={"ag-pill " + tone}>{children}</span>;
export const Fact = ({ k, v }: { k: string; v: ReactNode }) => <div><span>{k}</span><b>{v}</b></div>;
/** Why an option is locked. Always visible, so a greyed-out choice is never a puzzle. */
export const LockText = ({ id, children }: { id?: string; children: ReactNode }) => <p id={id} className="ag-lock"><LockKeyhole aria-hidden="true"/><span>{children}</span></p>;
export function Segmented<T extends string>({ label, value, options, onChange, locked }: { label: string; value: T; options: [T, string][]; onChange: (value: T) => void; locked?: { option: T; reason: string } | null }) {
  const id = useId();
  return <div className="ag-field"><span aria-hidden="true">{label}</span><div className="ag-seg" role="group" aria-label={label}>{options.map(([v, text]) => { const off = locked?.option === v;
    return <button type="button" key={v} aria-pressed={v === value} disabled={off} aria-describedby={off ? id : undefined} onClick={() => onChange(v)}>{off && <LockKeyhole aria-hidden="true"/>}{text}</button>; })}</div>{locked && <LockText id={id}>{locked.reason}</LockText>}</div>;
}
export const ErrorText = ({ id, children }: { id?: string; children: ReactNode }) => <p id={id} className="ag-err"><CircleAlert aria-hidden="true"/><span>{children}</span></p>;
/** An amount with its currency sign and unit. "big" is the headline rate. */
export function RateInput({ label, value, unit, currency, onChange, field, error, big }: { label: string; value: string; unit: Unit; currency: string; onChange: (value: string) => void; field: string; error?: string; big?: boolean }) {
  const id = fieldId(field), percent = unit === "percent";
  return <><label className={big ? "ag-rate" : "ag-inline"} data-bad={error ? true : undefined}>{!percent && <span>{currencySign(currency)}</span>}
    <input id={id} inputMode="decimal" autoComplete="off" placeholder={percent ? "0" : "0.00"} aria-label={label} aria-invalid={!!error} aria-describedby={error ? id + "-error" : undefined} value={value} onChange={e => onChange(e.target.value)}/>
    <em>{percent ? "% of job pay" : unitWord(unit)}</em></label>{error && <ErrorText id={id + "-error"}>{error}</ErrorText>}</>;
}
export function ErrorSummary({ issues, onPick }: { issues: Issue[]; onPick: (issue: Issue) => void }) {
  if (!issues.length) return null;
  return <div className="ag-errsum" role="alert" tabIndex={-1}><CircleAlert aria-hidden="true"/><div><strong>{issues.length === 1 ? "Fix 1 thing to continue" : `Fix ${issues.length} things to continue`}</strong>
    {issues.map((i, n) => <button type="button" key={i.field + n} onClick={() => onPick(i)}>{i.short}</button>)}</div></div>;
}
/** Bottom sheet on phones, centred on larger screens. Focus is trapped by Radix. */
export function Sheet({ open, onClose, title, description, children }: { open: boolean; onClose: () => void; title: string; description?: ReactNode; children: ReactNode }) {
  return <Dialog.Root open={open} onOpenChange={next => { if (!next) onClose(); }}><Dialog.Portal><Dialog.Overlay className="ag-scrim"/>
    <div className="pay-shell ag"><Dialog.Content className="ag-sheet" {...(description ? {} : { "aria-describedby": undefined })}><Dialog.Title>{title}</Dialog.Title>{description && <Dialog.Description asChild><p>{description}</p></Dialog.Description>}{children}</Dialog.Content></div>
  </Dialog.Portal></Dialog.Root>;
}

// ---- Example earnings ------------------------------------------------------
function Quantity({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return <label>{label}<Input inputMode="decimal" autoComplete="off" value={value} aria-invalid={!validRate(value)} onChange={e => onChange(e.target.value)}/></label>;
}
export function TryJob({ terms, value, onChange, clientName, bare }: { terms: Terms; value: Try; onChange: (v: Try) => void; clientName: (id: string) => string; bare?: boolean }) {
  const has = (kind: string) => terms.rules.components.some(c => c.kind === kind), example = exampleEarnings(terms, value), id = useId();
  const specials = terms.rules.components.filter(c => c.client_id || c.vehicle_type), patch = (change: Partial<Try>) => onChange({ ...value, ...change });
  const flags = ([["weekend_uplift", "weekend", "Weekend"], ["bank_holiday_uplift", "bankHoliday", "Bank holiday"], ["urgent", "urgent", "Urgent"]] as const).filter(([kind]) => has(kind));
  const body = <>{!!specials.length && <label className="ag-field ag-gap"><span>Job for</span><select value={value.special} onChange={e => patch({ special: e.target.value })}><option value="">Anyone, standard rate</option>
    {specials.map((s, i) => <option key={i} value={String(i)}>{[s.client_id ? clientName(s.client_id) : "", s.vehicle_type ?? ""].filter(Boolean).join(", ") || "Special rate"}</option>)}</select></label>}
    <div className="ag-sim">{has("per_mile") && <Quantity label="Miles" value={value.miles} onChange={miles => patch({ miles })}/>}{has("hourly") && <Quantity label="Hours worked" value={value.hours} onChange={hours => patch({ hours })}/>}
      {has("waiting") && <Quantity label="Waiting hours" value={value.wait} onChange={wait => patch({ wait })}/>}{has("overnight") && <Quantity label="Nights away" value={value.nights} onChange={nights => patch({ nights })}/>}
      {has("repositioning") && <Quantity label="Repositioning miles" value={value.reposition} onChange={reposition => patch({ reposition })}/>}</div>
    {!!flags.length && <div className="ag-flags">{flags.map(([, key, text]) => <button type="button" key={key} aria-pressed={value[key]} onClick={() => patch({ [key]: !value[key] })}>{text}</button>)}</div>}
    {example ? <><dl>{example.lines.map((l, i) => <Row key={l.kind + i} k={l.label} v={l.amount}/>)}{example.vat && <Row k={terms.vat_mode === "inclusive" ? "VAT, included above" : "VAT added"} v={example.vat}/>}</dl>
      {example.retainer && <p className="ag-say ag-gap">Plus the {example.retainer} retainer.</p>}
      <div className="ag-total"><span id={id}>Driver earns</span><strong aria-labelledby={id}>{example.total}</strong></div></> : <p className="ag-say">Complete the rates and quantities to see what the driver would earn.</p>}</>;
  return bare ? body : <Card icon={Calculator} title={terms.rules.components.some(c => c.kind === "per_day" || c.kind === "daily_guarantee") ? "Try a day" : "Try a job"} hint="Updates as you change the rates">{body}</Card>;
}
export function EarnBar({ terms, value, onChange }: { terms: Terms; value: Try; onChange: () => void }) {
  const example = exampleEarnings(terms, value);
  return example ? <button type="button" className="ag-earn" onClick={onChange}><span>Driver earns<small>{tryText(terms, value)}</small></span><strong>{example.total}</strong><em>Change</em></button>
    : <div className="ag-earn blank"><span>Driver earns<small>Complete the rates to see this</small></span></div>;
}
