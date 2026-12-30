/** Movex: jobs waiting for details, invoices to check, and the import's own settings. */
import { useState } from "react";
import { Link } from "react-router-dom";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { WarningCallout } from "@/components/ui-kit";
import { ControlHeader, ControlSection, ControlShell } from "@/features/control/components/shared/ControlShell";
import { toast } from "@/hooks/use-toast";
import { useClients } from "@/hooks/useClients";
import { isSelfBilled } from "@/lib/billingMethod";
import { formatGbp, ukDate } from "@/lib/formatDisplay";
import { MovexJobRow } from "../components/MovexToFinish";
import {
  isPastUnmatched, movexActions, needsFinishing, openMovexPdf, useJobChoices, useMovexAction, useMovexInvoices, useMovexJobs, useMovexProblems, useMovexSettings,
  type MovexInvoiceRow, type MovexJob, type MovexSettings,
} from "../api/movexApi";
import { buildIntakeScript, INTAKE_MANIFEST, intakeUrl } from "../lib/intakeScript";
import { CAN_CONFIRM, invoiceReason, movexFees, priceGap, problemText } from "../lib/movexMoney";

const SELECT = "mt-1 h-11 w-full rounded-md border border-input bg-card px-3 text-base sm:h-10 sm:text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring";
const failed = (title: string) => (e: unknown) => toast({ title, description: (e as Error).message, variant: "destructive" });
const say = (n: number, one: string) => `${n} ${one}${n === 1 ? "" : "s"}`;

/** Opened first, then pointed at the file: a window opened after waiting is blocked on phones. */
async function showPdf(path: string) {
  const tab = window.open("", "_blank");
  if (tab) tab.opener = null;
  try {
    const url = await openMovexPdf(path);
    if (tab) tab.location.href = url;
    else window.location.assign(url);
  } catch (e) {
    tab?.close();
    failed("Couldn't open the invoice")(e);
  }
}

export default function MovexPage() {
  const settings = useMovexSettings();
  const jobs = useMovexJobs();
  const invoices = useMovexInvoices();
  const problems = useMovexProblems();
  const clear = useMovexAction(movexActions.clearProblem);
  const error = settings.error ?? jobs.error ?? invoices.error ?? problems.error;

  const list = jobs.data ?? [];
  const toFinish = list.filter((m) => needsFinishing(m)).sort((a, b) => (a.collection_date ?? "").localeCompare(b.collection_date ?? ""));
  const cancelled = list.filter((m) => m.cancelled_at && m.job && !m.job.is_hidden && !["cancelled", "archived", "completed"].includes(m.job.status));
  const past = list.filter((m) => isPastUnmatched(m));
  const waiting = (invoices.data ?? []).filter((i) => i.status === "needs_check");
  const recorded = (invoices.data ?? []).filter((i) => i.status === "recorded");
  const paid = new Map(recorded.map((i) => [i.movex_job_id, i.net_paid]));
  const gaps = list.flatMap((m) => {
    if (!m.job || m.job.status === "draft" || m.job.status === "aborted") return [];
    const gap = priceGap(paid.get(m.movex_job_id) ?? m.net_price, [m.price, m.returnPrice]);
    return gap ? [{ m, gap }] : [];
  });

  return (
    <ControlShell>
      <ControlHeader title="Movex" subtitle="Accepted jobs and paid invoices, brought in from your email" />
      {error ? (
        <WarningCallout severity="critical">{(error as Error).message}</WarningCallout>
      ) : settings.isLoading || jobs.isLoading || invoices.isLoading ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 aria-hidden className="h-4 w-4 animate-spin" />Loading Movex</p>
      ) : (
        <>
          {!settings.data?.intake_key_set_at && <WarningCallout severity="info">Your Gmail isn't connected yet. Follow the steps under “Connect Gmail” below.</WarningCallout>}

          {cancelled.map((m) => (
            <WarningCallout key={m.id} severity="critical" action={<Link className="shrink-0 font-semibold text-primary underline" to={`/jobs/${m.job_id}?from=%2Fcontrol%2Fmovex`}>Open job</Link>}>
              Movex says job {m.movex_job_id} ({m.job?.external_job_number}) is cancelled. It is still live in Axentra.
            </WarningCallout>
          ))}

          <ControlSection title="Jobs to finish" description={toFinish.length ? say(toFinish.length, "job") : undefined} flush>
            {toFinish.length ? <ul className="divide-y border-t">{toFinish.map((m) => <li key={m.id}><MovexJobRow movex={m} /></li>)}</ul>
              : <p className="px-4 pb-4 text-sm text-muted-foreground">No Movex jobs are waiting for details.</p>}
          </ControlSection>

          {(problems.data ?? []).length > 0 && (
            <ControlSection title="Emails that weren't used" flush>
              <ul className="divide-y border-t">
                {problems.data!.map((p) => (
                  <li key={p.message_id} className="flex items-start gap-3 px-4 py-3 text-sm">
                    <span className="min-w-0 flex-1"><span className="block font-semibold">{p.subject}</span><span className="block text-xs text-muted-foreground">{ukDate(p.received_at)}. {problemText(p.reason)}</span></span>
                    <Button size="sm" variant="outline" className="min-h-11 lg:min-h-0" disabled={clear.isPending} onClick={() => clear.mutate(p.message_id, { onError: failed("Couldn't remove it") })}>Dealt with</Button>
                  </li>
                ))}
              </ul>
            </ControlSection>
          )}

          <ControlSection title="Invoices to check" description={waiting.length ? say(waiting.length, "invoice") : undefined} flush>
            {waiting.length ? <ul className="divide-y border-t">{waiting.map((i) => <li key={i.id}><WaitingInvoice invoice={i} clientId={settings.data?.client_id} /></li>)}</ul>
              : <p className="px-4 pb-4 text-sm text-muted-foreground">No invoices are waiting.</p>}
          </ControlSection>

          {gaps.length > 0 && (
            <ControlSection title="Prices that differ from Movex" description="Your price in Axentra against what Movex pays after its fee" flush>
              <ul className="divide-y border-t">{gaps.map(({ m, gap }) => <li key={m.id}><PriceGap movex={m} gap={gap} /></li>)}</ul>
            </ControlSection>
          )}

          {past.length > 0 && (
            <details className="rounded-xl border bg-card">
              <summary className="min-h-11 cursor-pointer px-4 py-3 text-sm font-semibold">{past.length === 1 ? "1 past Movex job isn't in Axentra" : `${past.length} past Movex jobs aren't in Axentra`}</summary>
              <ul className="divide-y border-t">{past.map((m) => <li key={m.id}><MovexJobRow movex={m} /></li>)}</ul>
            </details>
          )}

          <Recorded list={recorded} />
          <Settings settings={settings.data ?? null} />
        </>
      )}
    </ControlShell>
  );
}

function WaitingInvoice({ invoice: i, clientId }: { invoice: MovexInvoiceRow; clientId: string | undefined }) {
  const confirm = useMovexAction(movexActions.confirmInvoice);
  const dismiss = useMovexAction(movexActions.dismissInvoice);
  const choosing = i.reason === "JOB_NOT_FOUND";
  const choices = useJobChoices(clientId, i.collection_date, choosing);
  const [out, setOut] = useState("");
  const [back, setBack] = useState("");
  const busy = confirm.isPending || dismiss.isPending;
  const record = (args: { jobId?: string; returnJobId?: string | null }) =>
    confirm.mutate({ id: i.id, ...args }, {
      onSuccess: (reason) => toast(reason ? { title: "Not recorded yet", description: invoiceReason(reason) } : { title: `Invoice ${i.invoice_number} is recorded`, description: `${formatGbp(i.gross)}, paid.` }),
      onError: failed("Couldn't record the invoice"),
    });
  const done = (choices.data ?? []).filter((c) => c.status === "completed" || c.status === "closed");
  const option = (c: (typeof done)[number]) => <option key={c.id} value={c.id}>{c.external_job_number} · {c.vehicle_reg} · {c.pickup_postcode} to {c.delivery_postcode}</option>;
  return (
    <div className="space-y-3 px-4 py-3">
      <div className="flex items-start justify-between gap-3 text-sm">
        <span className="min-w-0"><span className="block font-semibold">{i.regs.join(" and ")}</span>
          <span className="block text-xs text-muted-foreground">Invoice {i.invoice_number} · {ukDate(i.invoice_date)} · Movex job {i.movex_job_id}</span></span>
        <span className="shrink-0 text-right tabular-nums"><span className="block font-semibold">{formatGbp(i.net_paid)}</span><span className="block text-xs text-muted-foreground">of {formatGbp(i.gross)}</span></span>
      </div>
      <p className="text-sm">{invoiceReason(i.reason)}</p>
      {choosing && (
        <div className="grid gap-3 sm:grid-cols-2">
          <div><Label htmlFor={`out-${i.id}`}>Job</Label>
            <select id={`out-${i.id}`} className={SELECT} value={out} onChange={(e) => setOut(e.target.value)}><option value="">{choices.isLoading ? "Loading jobs" : done.length ? "Choose a job" : "No finished jobs around that date"}</option>{done.map(option)}</select></div>
          {i.regs.length > 1 && <div><Label htmlFor={`back-${i.id}`}>Return car</Label>
            <select id={`back-${i.id}`} className={SELECT} value={back} onChange={(e) => setBack(e.target.value)}><option value="">None</option>{done.filter((c) => c.id !== out).map(option)}</select></div>}
        </div>
      )}
      <div className="flex flex-wrap gap-2 max-lg:[&_button]:min-h-11">
        {choosing && <Button size="sm" disabled={busy || !out} onClick={() => record({ jobId: out, returnJobId: back || null })}>Record it</Button>}
        {CAN_CONFIRM.has(i.reason ?? "") && <Button size="sm" disabled={busy} onClick={() => record({})}>It's right, record it</Button>}
        {i.reason === "JOB_NOT_FINISHED" && <Button size="sm" variant="outline" disabled={busy} onClick={() => record({})}>Try again</Button>}
        <Button size="sm" variant="outline" onClick={() => void showPdf(i.pdf_path)}>View invoice</Button>
        <Button size="sm" variant="ghost" disabled={busy} onClick={() => dismiss.mutate(i.id, { onError: failed("Couldn't remove it") })}>Don't record</Button>
      </div>
    </div>
  );
}

function PriceGap({ movex: m, gap }: { movex: MovexJob; gap: { ours: number; theirs: number } }) {
  const use = useMovexAction(movexActions.usePrice);
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm">
      <span className="min-w-0"><span className="block font-semibold">{[m.job?.vehicle_reg, m.return_job?.vehicle_reg].filter(Boolean).join(" and ")}</span>
        <span className="block text-xs text-muted-foreground">{[m.job?.external_job_number, m.return_job?.external_job_number].filter(Boolean).join(" and ")} · Movex {m.movex_job_id}</span></span>
      <span className="tabular-nums">Yours {formatGbp(gap.ours)}, Movex {formatGbp(gap.theirs)}</span>
      <Button size="sm" variant="outline" className="min-h-11 lg:min-h-0" disabled={use.isPending} onClick={() => use.mutate(m.id, { onSuccess: () => toast({ title: "Price updated" }), onError: failed("Couldn't change the price") })}>Use {formatGbp(gap.theirs)}</Button>
    </div>
  );
}

function Recorded({ list }: { list: MovexInvoiceRow[] }) {
  if (!list.length) return null;
  const sum = (f: (i: MovexInvoiceRow) => number) => list.reduce((s, i) => s + Number(f(i)), 0);
  return (
    <details className="rounded-xl border bg-card">
      <summary className="min-h-11 cursor-pointer px-4 py-3 text-sm font-semibold">{say(list.length, "invoice")} recorded</summary>
      <p className="px-4 pb-3 text-sm text-muted-foreground">{formatGbp(sum((i) => i.gross))} earned, {formatGbp(sum((i) => Number(i.fee_amount) + Number(i.fee_vat_amount)))} in Movex fees, {formatGbp(sum((i) => i.net_paid))} paid.</p>
      <ul className="divide-y border-t">
        {list.map((i) => (
          <li key={i.id} className="flex items-center justify-between gap-3 px-4 py-2 text-sm">
            <span className="min-w-0"><span className="block font-semibold">{i.regs.join(" and ")}</span><span className="block text-xs text-muted-foreground">Invoice {i.invoice_number} · {ukDate(i.invoice_date)}</span></span>
            <span className="tabular-nums">{formatGbp(i.net_paid)}</span>
            <Button size="sm" variant="ghost" className="min-h-11 lg:min-h-0" onClick={() => void showPdf(i.pdf_path)} aria-label={`View invoice ${i.invoice_number}`}>View</Button>
          </li>
        ))}
      </ul>
    </details>
  );
}

function Settings({ settings }: { settings: MovexSettings | null }) {
  const { data: clients } = useClients();
  const options = (clients ?? []).filter(isSelfBilled);
  const save = useMovexAction(movexActions.saveSettings);
  const newKey = useMovexAction(movexActions.newKey);
  const stop = useMovexAction(movexActions.stop);
  const [client, setClient] = useState<string | null>(null);
  const [fee, setFee] = useState(String(settings?.fee_percent ?? 6));
  const [vat, setVat] = useState(String(settings?.fee_vat_percent ?? 20));
  const [script, setScript] = useState<string | null>(null);
  const clientId = client ?? settings?.client_id ?? (options.length === 1 ? options[0].id : "");
  const feeN = Number(fee), vatN = Number(vat);
  const valid = !!clientId && fee.trim() !== "" && vat.trim() !== "" && feeN >= 0 && feeN < 100 && vatN >= 0 && vatN <= 100;
  const example = valid ? movexFees(100, feeN, vatN) : null;

  const copy = async (text: string, what: string) => {
    try { await navigator.clipboard.writeText(text); toast({ title: `${what} copied` }); }
    catch { toast({ title: "Couldn't copy", description: "Select the text and copy it yourself.", variant: "destructive" }); }
  };
  const connect = () => newKey.mutate(undefined as void, {
    onSuccess: (key) => setScript(buildIntakeScript(intakeUrl(import.meta.env.VITE_SUPABASE_URL as string), key)),
    onError: failed("Couldn't create the script"),
  });

  return (
    <>
      <ControlSection title="Movex fee" description="Taken off the agreed price to give the job price">
        <form className="space-y-3" onSubmit={(e) => { e.preventDefault(); if (valid) save.mutate({ clientId, fee: feeN, vat: vatN }, { onSuccess: () => toast({ title: "Saved", description: "Used for the next jobs that come in." }), onError: failed("Couldn't save") }); }}>
          <div className="grid gap-3 sm:grid-cols-3">
            <div><Label htmlFor="movex-client">Movex in your clients</Label>
              <select id="movex-client" className={SELECT} value={clientId} onChange={(e) => setClient(e.target.value)}><option value="">Choose the client</option>{options.map((c) => <option key={c.id} value={c.id}>{c.company || c.name}</option>)}</select></div>
            <div><Label htmlFor="movex-fee">Fee (%)</Label><Input id="movex-fee" className="mt-1 h-11 sm:h-10" inputMode="decimal" value={fee} onChange={(e) => setFee(e.target.value)} /></div>
            <div><Label htmlFor="movex-vat">VAT on the fee (%)</Label><Input id="movex-vat" className="mt-1 h-11 sm:h-10" inputMode="decimal" value={vat} onChange={(e) => setVat(e.target.value)} /></div>
          </div>
          {example && <p className="text-xs text-muted-foreground">A £100.00 job becomes {formatGbp(example.net)}.</p>}
          <Button type="submit" size="sm" className="min-h-11 lg:min-h-0" disabled={!valid || save.isPending}>Save</Button>
        </form>
      </ControlSection>

      <ControlSection title="Connect Gmail" description={settings?.last_received_at ? `Last checked ${new Date(settings.last_received_at).toLocaleString("en-GB", { dateStyle: "short", timeStyle: "short" })}` : settings?.intake_key_set_at ? "Script created, nothing received yet" : undefined}>
        {!settings ? <p className="text-sm text-muted-foreground">Save the Movex fee first.</p> : (
          <div className="space-y-3 text-sm">
            <p>A small free script in your own Google account sends Movex emails here every 10 minutes. It can read your Gmail but can't change or send anything.</p>
            {script ? (
              <>
                <ol className="list-decimal space-y-2 pl-5">
                  <li>On a computer, open <a className="font-semibold text-primary underline" href="https://script.google.com/home/projects/create" target="_blank" rel="noreferrer">Google Apps Script</a>, signed in to the Gmail that Movex emails.</li>
                  <li>Replace everything in <b>Code.gs</b> with this script. <Button size="sm" variant="outline" className="ml-1" onClick={() => void copy(script, "Script")}>Copy script</Button></li>
                  <li>In Project Settings, tick <b>Show “appsscript.json” manifest file</b>. Open that file and replace everything in it. <Button size="sm" variant="outline" className="ml-1" onClick={() => void copy(INTAKE_MANIFEST, "Manifest")}>Copy manifest</Button></li>
                  <li>Save, choose <b>start</b> at the top, press <b>Run</b> and allow access. Google warns that the app isn't verified because it's your own script.</li>
                </ol>
                <WarningCallout severity="warning">The script holds a private key and is only shown now. Don't share it. If you lose it, create a new one here.</WarningCallout>
                <textarea readOnly aria-label="Gmail script" value={script} rows={6} className="w-full rounded-md border bg-muted p-2 font-mono text-xs" />
              </>
            ) : (
              <div className="flex flex-wrap gap-2 max-lg:[&_button]:min-h-11">
                <Button size="sm" disabled={newKey.isPending} onClick={connect}>{settings.intake_key_set_at ? "Create a new script" : "Create the script"}</Button>
                {settings.intake_key_set_at && <Button size="sm" variant="outline" disabled={stop.isPending} onClick={() => stop.mutate(undefined as void, { onSuccess: () => toast({ title: "Gmail disconnected" }), onError: failed("Couldn't disconnect") })}>Disconnect</Button>}
              </div>
            )}
            {!script && settings.intake_key_set_at && <p className="text-xs text-muted-foreground">Creating a new script stops the old one working.</p>}
          </div>
        )}
      </ControlSection>
    </>
  );
}
