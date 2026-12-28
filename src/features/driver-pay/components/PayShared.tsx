import type { ReactNode } from "react";
import type { useAction } from "../usePayAction";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { AlertCircle, CheckCircle2, Loader2, Clock3, FileText, LockKeyhole } from "lucide-react";
import type { Driver } from "../workspaceApi";
import { readableState } from "../workspaceApi";

export const selectClass = "h-11 w-full rounded-md border border-input bg-background px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
export function Field({ label, children }: { label: string; children: ReactNode }) {
  return <label className="grid gap-1.5 text-sm font-medium min-w-0"><span>{label}</span>{children}</label>;
}
export function DriverSelect({ drivers, value, onChange, all = false }: { drivers: Driver[]; value: string; onChange: (value: string)=>void; all?: boolean }) {
  return <Field label="Driver"><select className={selectClass} value={value} onChange={e=>onChange(e.target.value)}>
    <option value="">{all?"All drivers":"Select driver"}</option>{drivers.map(d=><option key={d.id} value={d.id}>{d.name}{d.active?"":" (inactive)"}</option>)}
  </select></Field>;
}
export function Notice({ error, children }: { error?: boolean; children: ReactNode }) {
  return <div role={error?"alert":"status"} className={"relative flex items-start gap-2 overflow-hidden rounded-xl border p-3 text-sm "+(error?"border-destructive/20 bg-danger-soft pl-4 text-foreground before:absolute before:inset-y-0 before:left-0 before:w-1 before:bg-destructive":"border-border text-muted-foreground bg-muted/40")}>{error?<AlertCircle className="h-4 w-4 shrink-0 mt-0.5 text-destructive" strokeWidth={2.25}/>:<CheckCircle2 className="h-4 w-4 shrink-0 mt-0.5"/>}<span>{children}</span></div>;
}
export function LoadState({ loading, error }: { loading: boolean; error: unknown }) {
  if (error) return <Notice error>{error instanceof Error?readableState(error.message):"Unable to load this section."}</Notice>;
  if (loading) return <div role="status" className="p-8 flex items-center justify-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin"/>Loading…</div>;
  return null;
}
export function Status({ value }: { value: string }) {
  const blocked=/^(held|superseded|not_reimbursable|blocked|failed|rejected)/.test(value);
  const positive=["payable","approved","already_paid","fully_paid","active","reconciled"].includes(value);
  const pending=/pending|review_required/.test(value);
  const tone=blocked?"blocked":positive?"positive":pending?"pending":value==="partially_paid"?"partial":"quiet";
  const Icon=blocked?AlertCircle:positive?CheckCircle2:pending?Clock3:value==="locked"?LockKeyhole:value==="draft"?FileText:null;
  return <span className={"pay-state "+tone}>{Icon&&<Icon aria-hidden="true"/>}{readableState(value)}</span>;
}
export function Table({ headers, children }: { headers: string[]; children: ReactNode }) {
  // Keep one set of live controls. Mobile rows reflow using the same column headings.
  const labels=Object.fromEntries(headers.map((h,i)=>["--pay-col-"+(i+1),JSON.stringify(h)]));
  return <div style={labels as React.CSSProperties} className="pay-records overflow-x-auto rounded-md border" tabIndex={0} aria-label="Scrollable financial table"><table className="w-full text-sm"><thead className="bg-muted/50 text-muted-foreground"><tr>{headers.map(h=><th key={h} scope="col" className="px-3 py-3 text-left font-medium whitespace-nowrap">{h}</th>)}</tr></thead><tbody className="divide-y">{children}</tbody></table></div>;
}
export function Cell({ children, secondary }: { children: ReactNode; secondary?:boolean }) { return <td data-secondary={secondary||undefined} className="px-3 py-3 align-top">{children}</td>; }
export function Empty({ children }: { children: ReactNode }) { return <p className="py-8 text-center text-sm text-muted-foreground">{children}</p>; }
export function ReasonFields({ reason, setReason, reference, setReference }: { reason: string; setReason:(v:string)=>void; reference?:string; setReference?:(v:string)=>void }) {
  return <div className="grid sm:grid-cols-2 gap-3">{setReference&&<Field label="Evidence / agreement reference"><Input maxLength={500} value={reference??""} onChange={e=>setReference(e.target.value)}/></Field>}<Field label="Reason"><Input maxLength={1000} value={reason} onChange={e=>setReason(e.target.value)}/></Field></div>;
}
export function ActionFeedback({ action }: { action: ReturnType<typeof useAction> }) {
  return <>{action.error&&<Notice error>{action.error}</Notice>}{action.success&&<Notice>{action.success}</Notice>}</>;
}
export function ActionButton({ busy, disabled, children, onClick }: { busy:boolean; disabled?:boolean;children:ReactNode;onClick:()=>void }) {
  return <Button type="button" className="min-h-11" disabled={busy||disabled} onClick={onClick}>{busy&&<Loader2 className="mr-2 h-4 w-4 animate-spin"/>}{children}</Button>;
}
/** Why a save button is still grey, in words. Pass only what is missing. */
export function StillNeeded({ items }: { items: (string | false)[] }) {
  const missing = items.filter(Boolean);
  return missing.length ? <p className="text-sm text-muted-foreground">Still needed: {missing.join(", ")}.</p> : null;
}
export const tooShort = (text: string) => text.trim().length < 5;
export function TextInput({ label,value,onChange,inputMode="text" }: { label:string;value:string;onChange:(v:string)=>void;inputMode?:"text"|"decimal"|"numeric" }) {
  return <div className="grid gap-1.5"><Label>{label}<Input aria-label={label} inputMode={inputMode} value={value} onChange={e=>onChange(e.target.value)} className="mt-1.5"/></Label></div>;
}

export function Confirm({checked,change,children}:{checked:boolean;change:(value:boolean)=>void;children:ReactNode}) {
 return <label className="flex gap-2 items-start text-sm py-2"><input type="checkbox" className="h-5 w-5 shrink-0 accent-primary" checked={checked} onChange={e=>change(e.target.checked)}/><span>{children}</span></label>;
}
