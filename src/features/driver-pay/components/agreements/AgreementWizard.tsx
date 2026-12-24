import { useEffect, useRef, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronLeft, ChevronRight, Copy, Download, LockKeyhole } from "lucide-react";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import type { Json } from "@/integrations/supabase/types";
import { locksFor, neighbours, settle, type LockContext } from "../../agreementLocks";
import { checkForm, defaultTry, draftPayload, fieldId, fillReference, pricesByMiles, headlineText, startInstant, termsOf, toTerms, ukDate, ukLongDate, ukTime, type AgreementForm, type Issue, type Step } from "../../agreementModel";
import { downloadAgreement } from "../../agreementPdf";
import { usePayQueryKey, useRealJobs } from "./agreementQueries";
import { useAction } from "../../usePayAction";
import { payRpc, type Agreement, type AgreementHistory, type Driver } from "../../workspaceApi";
import { Notice } from "../PayShared";
import { Card, EarnBar, ErrorSummary, Row, Sheet, TryJob } from "./AgreementUi";
import { RateCalculator } from "./RateCalculator";
import { ExpensesStep, RatesStep, StructureStep } from "./AgreementSteps";
import { ConfirmSheet, DraftPill, PolicyCard, ReviewStep, VerifyCard, Who, type Checks } from "./AgreementReview";

/** The version a backdated one runs up to, if there is one. */
function pastNeighbour(form: AgreementForm, context: LockContext): number | undefined {
  const at = startInstant(form);
  return at && new Date(at) <= context.now ? neighbours(context, at).after?.version : undefined;
}
const byStart = (a: Agreement, b: Agreement) => new Date(b.effective_from).getTime() - new Date(a.effective_from).getTime();
const steps = ["Structure", "Rates", "Expenses", "Review"], titles = ["Set the structure", "Set the rates", "Choose expenses", "Review agreement"];
export interface WizardStart { form: AgreementForm; step: Step; revision: number }
export function AgreementWizard({ org, orgName, driver, history, start, refresh, onExit, onCopy }: { org: string; orgName: string; driver: Driver; history: AgreementHistory; start: WizardStart; refresh: () => void; onExit: () => void; onCopy: () => void }) {
  // Version facts are fixed when the wizard opens, so a background refresh after activation cannot renumber this screen.
  const [facts] = useState(() => { const latest = [...history.versions].sort(byStart)[0], current = history.versions.find(v => v.state === "active") ?? latest; return { latest, starts: history.versions.map(v => ({ version: v.version_no, start: v.effective_from, terms: termsOf(v) })), previous: current && { version: current.version_no, terms: termsOf(current) }, version: Math.max(0, ...[...history.versions, ...history.cancelled].map(v => v.version_no)) + 1, rates: new Map(history.versions.map(v => [v.version_no, termsOf(v)])) }; });
  const context: LockContext = { now: new Date(), latestStart: facts.latest?.effective_from ?? null, latestTerms: facts.latest ? termsOf(facts.latest) : null, versions: facts.starts };
  // Copied terms and saved drafts can predate a rule or a newer version, so they are settled on opening.
  const [opened] = useState(() => settle(fillReference(start.form, driver.id, facts.version), null, context)), [auto, setAuto] = useState<{ notes: string[]; before: AgreementForm | null; after: AgreementForm } | null>(() => opened.notes.length ? { notes: opened.notes, before: null, after: opened.form } : null);
  const [form, setForm] = useState(opened.form), [step, setStep] = useState<Step>(start.step), [revision, setRevision] = useState(start.revision), [saved, setSaved] = useState(() => JSON.stringify(opened.form));
  const [attempted, setAttempted] = useState<Step | -1>(-1), [checks, setChecks] = useState<Checks>([false, false]), [sample, setSample] = useState(defaultTry), [sheet, setSheet] = useState<"try" | "confirm" | "leave" | null>(null);
  const [active, setActive] = useState<Agreement | null>(null), [leftover, setLeftover] = useState(false), save = useAction(refresh), activate = useAction(refresh), top = useRef<HTMLDivElement>(null), key = usePayQueryKey(org);
  const clientsQuery = useQuery({ queryKey: key("clients"), queryFn: async () => { const { data, error } = await supabase.from("clients").select("id,name").eq("org_id", org).order("name"); if (error) throw new Error(error.message); return data ?? []; } });
  const jobs = useQuery({ queryKey: key("agreement-jobs", driver.id), enabled: step === 3 && !active, queryFn: () => payRpc("driver_pay_agreement_upcoming_jobs", { p_org_id: org, p_driver_profile_id: driver.id }) });
  const realJobs = useRealJobs(org, step === 1);
  const clients = clientsQuery.data ?? [], clientName = (id: string) => clients.find(c => c.id.toLowerCase() === id.toLowerCase())?.name ?? "Customer";
  const issues = checkForm(form, { ...context, latestVersion: facts.latest?.version_no }, clientsQuery.data);
  const runsBefore = pastNeighbour(form, context);
  const terms = toTerms(form), dirty = !active && JSON.stringify(form) !== saved;
  // A clash is shown as soon as it exists; other problems wait until Continue is pressed.
  const shown = issues.filter(i => step === 3 || (i.step === step && (attempted === step || i.short === "Set a fixed fee for aborted jobs"))), here = issues.filter(i => i.step === step);
  useEffect(() => { if (!dirty) return; const warn = (e: BeforeUnloadEvent) => e.preventDefault(); window.addEventListener("beforeunload", warn); return () => window.removeEventListener("beforeunload", warn); }, [dirty]);
  const toTop = () => requestAnimationFrame(() => { top.current?.scrollIntoView?.({ block: "start" }); top.current?.querySelector<HTMLElement>(".ag-errsum, h1")?.focus({ preventScroll: true }); });
  const change = (next: AgreementForm) => { const settled = settle(next, form, context); setForm(settled.form); if (settled.notes.length) setAuto({ notes: settled.notes, before: form, after: settled.form }); if (checks.some(Boolean)) setChecks([false, false]); };
  const go = (next: Step) => { setStep(next); setAuto(null); setAttempted(-1); toTop(); };
  const next = () => { if (here.length) { setAttempted(step); toTop(); } else go((step + 1) as Step); };
  const pick = (issue: Issue) => { if (issue.step !== step) { setStep(issue.step); setAttempted(issue.step); } requestAnimationFrame(() => { const el = document.getElementById(fieldId(issue.field)); el?.scrollIntoView?.({ block: "center" }); el?.focus({ preventScroll: true }); }); };
  const saveDraft = async () => {
    const snapshot = form, payload = draftPayload(snapshot, step) as unknown as Json;
    return save.run(JSON.stringify([payload, revision]), async () => { const r = await payRpc("driver_pay_save_agreement_draft", { p_org_id: org, p_driver_profile_id: driver.id, p_payload: payload, p_expected_revision: revision }); setRevision(r.revision); setSaved(JSON.stringify(snapshot)); }, "Draft saved. You can continue it on any device.");
  };
  const confirm = async () => {
    const args = { p_org_id: org, p_driver_profile_id: driver.id, p_effective_from: startInstant(form), p_verified_reference: form.reference.trim(), p_currency: terms.currency, p_currency_exponent: terms.currency_exponent, p_vat_mode: terms.vat_mode, p_vat_rate: Number(terms.vat_rate), p_settlement_cycle: terms.settlement_cycle, p_rules: terms.rules as unknown as Json, p_reason: form.reason.trim() };
    await activate.run(JSON.stringify(args), async id => {
      const result = await payRpc("driver_pay_activate_agreement_version", { ...args, p_request_id: id });
      setActive(result); setSheet(null); toTop();
      // The agreement is live at this point, so a draft that cannot be tidied away is only mentioned.
      if (revision) await payRpc("driver_pay_discard_agreement_draft", { p_org_id: org, p_driver_profile_id: driver.id, p_expected_revision: revision }).catch(() => setLeftover(true));
    }, "");
  };
  const back = () => dirty ? setSheet("leave") : onExit();
  if (active) return <div ref={top}><Activated until={neighbours({ now: context.now, versions: facts.starts }, active.effective_from).after} agreement={active} driver={driver} orgName={orgName} clientName={clientName} leftover={leftover} onExit={onExit} onCopy={onCopy}/></div>;
  const saveNote = save.error ? <Notice error>{save.error}</Notice> : save.success && !dirty ? <Notice>{save.success}</Notice> : null, stepProps = { form, change, issues: shown, locks: locksFor(form, context) };
  const aside = step === 1 ? <TryJob terms={terms} value={sample} onChange={setSample} clientName={clientName}/> : step === 2 ? <PolicyCard terms={terms}/> : null;
  const verify = <VerifyCard form={form} change={f => setForm(f)} checks={checks} setChecks={setChecks} blocked={!!issues.length} busy={activate.busy} error={save.error || (sheet ? "" : activate.error)} saved={dirty ? "" : save.success} onActivate={() => setSheet("confirm")} onBack={() => go(2)} onSave={() => void saveDraft()} saving={save.busy} first={!facts.previous}/>;
  return <div ref={top} className="ag-wizard"><div className="ag-head"><button type="button" className="ag-back" onClick={back}><ChevronLeft aria-hidden="true"/>Agreements</button><div className="ag-title"><h1 tabIndex={-1}>{step ? titles[step] : facts.previous ? "New version" : "New agreement"}</h1><DraftPill/></div>
      <ol className="ag-steps">{steps.map((s, i) => <li key={s} data-state={i < step ? "done" : i === step ? "now" : "next"} aria-current={i === step ? "step" : undefined}><i/><span>{i < step && <Check aria-label="Done"/>}{s}</span></li>)}</ol></div>
    <div className={"ag-grid" + (aside || step === 3 ? "" : " solo")}><div className="space-y-4">{auto && <div className="ag-auto" role="status"><LockKeyhole aria-hidden="true"/><div><strong>Changed to avoid a clash</strong>{auto.notes.map(n => <p key={n}>{n}</p>)}</div>{auto.before && form === auto.after && <button type="button" onClick={() => { setForm(auto.before!); setAuto(null); }}>Undo</button>}</div>}<ErrorSummary issues={shown} onPick={pick}/>
      {step === 0 && <><Card><Who name={driver.name} version={facts.version} previous={facts.previous?.version} before={runsBefore}/></Card><StructureStep {...stepProps} context={context}/></>}
      {step === 1 && <RatesStep {...stepProps} clients={clients} clientName={clientName} previous={facts.previous} calculator={pricesByMiles(terms) && <RateCalculator form={form} change={change} terms={terms} previous={facts.previous} jobs={realJobs} miles={sample.miles} onMiles={miles => setSample({ ...sample, miles })}/>}/>}{step === 2 && <ExpensesStep {...stepProps}/>}
      {step === 3 && <ReviewStep form={form} context={context} onStart={startAt => change({ ...form, starts: "date", startAt })} previous={facts.previous} version={facts.version} driverName={driver.name} jobs={jobs} clientName={clientName} rates={facts.rates} onEdit={() => go(1)}/>}
      {step < 3 && <>{saveNote}{step > 0 && <button type="button" className="ag-save" disabled={save.busy} onClick={() => void saveDraft()}>Save draft</button>}<div className={"ag-foot" + (step === 1 ? " stick" : "")}>{step === 1 && <EarnBar terms={terms} value={sample} onChange={() => setSheet("try")}/>}<div>{step ? <Button type="button" variant="outline" onClick={() => go((step - 1) as Step)}>Back</Button> : <Button type="button" variant="outline" disabled={save.busy} onClick={() => void saveDraft()}>Save draft</Button>}
        <Button type="button" disabled={!!shown.length} onClick={next}>{["Continue to rates", "Continue to expenses", "Review agreement"][step]}<ChevronRight/></Button></div></div></>}</div>
      {step === 3 ? <aside>{verify}</aside> : aside && <aside className="hidden lg:block">{aside}</aside>}</div>
    <Sheet open={sheet === "try"} onClose={() => setSheet(null)} title="Try a job"><TryJob bare terms={terms} value={sample} onChange={setSample} clientName={clientName}/><Button type="button" className="w-full" onClick={() => setSheet(null)}>Done</Button></Sheet>
    {sheet === "confirm" && <ConfirmSheet form={form} version={facts.version} driverName={driver.name} busy={activate.busy} error={issues.length ? "The start date no longer fits. Go back to Structure and check it." : activate.error} onClose={() => setSheet(null)} onConfirm={() => void confirm()}/>}
    <Sheet open={sheet === "leave"} onClose={() => setSheet(null)} title="Save your changes?" description="You have changes that are not saved in the draft.">{save.error && <Notice error>{save.error}</Notice>}<Button type="button" className="w-full" disabled={save.busy} onClick={() => void saveDraft().then(ok => { if (ok) onExit(); })}>Save draft and leave</Button><Button type="button" variant="outline" className="w-full ag-danger" onClick={onExit}>Leave without saving</Button><Button type="button" variant="outline" className="w-full" onClick={() => setSheet(null)}>Keep editing</Button></Sheet></div>;
}
function activatedText(a: Agreement, until?: number): string {
  const starts = new Date(a.effective_from), at = new Date(a.activated_at), day = ukLongDate(a.effective_from);
  if (starts > at) return `Jobs assigned from ${day} will use version ${a.version_no}. You can cancel it until then.`;
  if (starts.getTime() === at.getTime()) return `Version ${a.version_no} is live. Jobs assigned from now on use it.`;
  const end = until ? ` until version ${until} starts` : "";
  return `Version ${a.version_no} covers finished jobs collected from ${day}${end}. Next, choose which finished jobs to add to pay.`;
}
function Activated({ agreement: a, until, driver, orgName, clientName, leftover, onExit, onCopy }: Readonly<{ until?: { version: number; start: string }; agreement: Agreement; driver: Driver; orgName: string; clientName: (id: string) => string; leftover: boolean; onExit: () => void; onCopy: () => void }>) {
  const past = new Date(a.effective_from) < new Date(a.activated_at);
  return <div className="ag-narrow space-y-4"><button type="button" className="ag-back" onClick={onExit}><ChevronLeft aria-hidden="true"/>Agreements</button><Card className="ag-done"><span aria-hidden="true"><Check/></span><h1 tabIndex={-1}>Agreement activated</h1>
    <p role="status">{activatedText(a, until?.version)}</p>
    <dl><Row k="Driver" v={driver.name}/><Row k="Rate" v={headlineText(termsOf(a))}/><Row k="Reference" v={a.verified_reference}/><Row k="Activated" v={`${ukDate(a.activated_at)} at ${ukTime(a.activated_at)}`}/></dl>{leftover && <Notice>The saved draft was changed on another screen, so it was kept. You can discard it from Agreements.</Notice>}
    {past && <Button type="button" className="w-full mb-2.5" onClick={onExit}>Add finished jobs</Button>}<Button type="button" variant={past ? "outline" : "default"} className="w-full" onClick={() => downloadAgreement({ agreement: a, organisation: orgName, driverName: driver.name, clientName })}><Download/>Download agreement PDF</Button><div className="ag-two"><Button type="button" variant="outline" onClick={onCopy}><Copy/>Copy terms</Button><Button type="button" variant="outline" onClick={onExit}>View history</Button></div></Card></div>;
}
