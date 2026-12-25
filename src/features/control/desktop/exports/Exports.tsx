/** Files to take out of Axentra: the pack for the accountant, the Xero files, and the raw records. Nothing is sent anywhere. */
import { useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Progress } from "@/components/ui/progress";
import { useAuth } from "@/context/AuthContext";
import { CUSTOM, useAccountsDownloads } from "@/features/accounts/hooks/useAccountsDownloads";
import { useExports, type ExportKind } from "@/features/exports/hooks/useExports";
import { EXPENSE_CATEGORIES } from "@/lib/expenseApi";
import { formatGbp, ukDate } from "@/lib/formatDisplay";
import { cn } from "@/lib/utils";
import { Field } from "../admin/fields";
import { Fact, Facts, quiet, small } from "../JobAdvice";
import { Card, Go } from "../job/parts";
import { plural } from "../planTime";
import { Failed, Loading, Page, Pair, Pick } from "../platform/parts";
import { TONE } from "../platform/paths";
import type { VatThresholdStatus } from "@/features/accounts/lib/accountsReports";

type Accounts = ReturnType<typeof useAccountsDownloads>;
const WORDS = "text-[13px] leading-[18px] text-muted-foreground";

function Download({ busy, disabled, main, onClick, children }: { busy: boolean; disabled: boolean; main?: boolean; onClick: () => void; children: ReactNode }) {
  return <Button type="button" size="sm" variant={main ? "default" : "outline"} className={main ? small : quiet} disabled={disabled} onClick={onClick}>{busy && <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />}{children}</Button>;
}

const Tick = ({ on, onChange, children }: { on: boolean; onChange: (on: boolean) => void; children: ReactNode }) => (
  <label className="flex items-center gap-2 text-[13px]"><Checkbox checked={on} onCheckedChange={(v) => onChange(v === true)} />{children}</label>
);

/** What to put right before the files go to anyone. */
function exportHeadline(a: Pick<Accounts, "period" | "summary">): string {
  if (!a.period || !a.summary) return "Exports";
  const { draftsExcluded: drafts, expensesWithoutReceipt: receipts } = a.summary;
  const when = a.period.label === "Custom period" ? "These dates" : a.period.label;
  if (drafts || receipts) return `${when}: ${[drafts && `${plural(drafts, "draft invoice")} left out`, receipts && `${plural(receipts, "expense")} with no receipt`].filter(Boolean).join(", ")}`;
  return a.summary.invoiceCount || a.summary.expenses ? `${when}: nothing missing` : `${when}: nothing recorded yet`;
}

const VAT_TEXT: Record<VatThresholdStatus["level"], string> = {
  ok: "Well under the limit.",
  approaching: "Over 80% of the limit. Check this each month.",
  close: "Within 5% of the limit. Speak to your accountant about registering.",
  exceeded: "Over the limit. You must register within 30 days of the end of the month you went over. Speak to your accountant now.",
};

function VatCard({ vat }: { vat: VatThresholdStatus }) {
  return (
    <Card title="VAT limit" side={<span className="text-[13px] tabular-nums text-muted-foreground">{vat.percent}% used</span>}>
      <p className="mb-2 text-[13px] tabular-nums"><span className="font-semibold">{formatGbp(vat.turnover)}</span> of {formatGbp(vat.threshold)}</p>
      <Progress value={Math.min(100, vat.percent)} aria-label="Share of the VAT registration limit used" className="h-2" />
      <p className={cn("mt-2.5 text-[13px] leading-[18px]", vat.level === "exceeded" ? TONE.danger : vat.level === "ok" ? "text-muted-foreground" : TONE.warning)}>{VAT_TEXT[vat.level]}</p>
      <p className="mt-1 text-xs text-muted-foreground">Invoices sent from {ukDate(vat.from)} to {ukDate(vat.to)}. Drafts are not counted.</p>
    </Card>
  );
}

function XeroSettings({ a }: { a: Accounts }) {
  const { xero, saveXero } = a;
  const code = (key: string) => (v: string) => saveXero({ ...xero, expenseAccounts: { ...xero.expenseAccounts, [key]: v } });
  return (
    <div className="mt-4 space-y-4 border-t pt-4">
      <p className={WORDS}>These must match your Xero exactly. The first ones are Xero's own UK codes, so check them with your accountant. They are saved in this browser only.</p>
      <div className="grid grid-cols-2 gap-3 min-[1240px]:grid-cols-3">
        <Field label="Sales account" value={xero.salesAccount} onChange={(v) => saveXero({ ...xero, salesAccount: v })} />
        <Field label="Recharged expenses account" value={xero.rechargeAccount} onChange={(v) => saveXero({ ...xero, rechargeAccount: v })} />
        <Field label="Other expenses account" value={xero.expenseAccounts.default ?? ""} onChange={code("default")} />
        {EXPENSE_CATEGORIES.filter((c) => c !== "Misc / Other").map((c) => <Field key={c} label={c} value={xero.expenseAccounts[c] ?? ""} onChange={code(c)} />)}
        <Field label="Tax rate, no VAT" value={xero.taxNoVat} onChange={(v) => saveXero({ ...xero, taxNoVat: v })} />
        <Field label="Tax rate, sales 20%" value={xero.taxSalesStandard} onChange={(v) => saveXero({ ...xero, taxSalesStandard: v })} />
        <Field label="Tax rate, purchases 20%" value={xero.taxPurchasesStandard} onChange={(v) => saveXero({ ...xero, taxPurchasesStandard: v })} />
      </div>
      <Button type="button" size="sm" variant="outline" className={quiet} onClick={a.resetXero}>Go back to Xero's own codes</Button>
    </div>
  );
}

const RECORDS: { kind: ExportKind; name: string; what: string; by: string }[] = [
  { kind: "jobs", name: "Jobs", what: "Vehicle, addresses, driver and price", by: "the day the job was added" },
  { kind: "inspections", name: "Inspections", what: "Collection and delivery checks, mileage, fuel and condition", by: "the day it was added" },
  { kind: "expenses", name: "Expenses", what: "Category, amount and whether it is charged to the client", by: "the day of the expense" },
];

function RecordsCard({ everyone }: { everyone: boolean }) {
  const { busy, filters, setFilters, run } = useExports();
  const { dateFrom, dateTo } = filters;
  const wrong = !!dateFrom && !!dateTo && dateFrom > dateTo;
  return (
    <Card title="Records as spreadsheets" side={<span className="text-xs text-muted-foreground">{everyone ? "Every organisation" : "Your organisation"}</span>}>
      <div className="grid max-w-[340px] grid-cols-2 gap-3">
        <Field type="date" label="From" value={dateFrom ?? ""} onChange={(v) => setFilters((f) => ({ ...f, dateFrom: v || undefined }))} />
        <Field type="date" label="To" value={dateTo ?? ""} onChange={(v) => setFilters((f) => ({ ...f, dateTo: v || undefined }))} />
      </div>
      <p className={cn("mt-2 text-xs", wrong ? TONE.danger : "text-muted-foreground")} role={wrong ? "alert" : undefined}>{wrong ? "Choose a start date that is on or before the end date." : dateFrom || dateTo ? "Only records between these dates." : "Leave both blank for everything."}</p>
      <ul className="mt-3 divide-y border-t">
        {RECORDS.map((r) => (
          <li key={r.kind} className="flex items-center justify-between gap-4 py-3">
            <div className="min-w-0 text-[13px] leading-[18px]"><p className="font-semibold">{r.name}</p><p className="text-muted-foreground">{r.what}. Dates go by {r.by}.</p></div>
            <Download busy={busy === r.kind} disabled={busy !== null || wrong} onClick={() => void run(r.kind)}>Download {r.name.toLowerCase()}</Download>
          </li>
        ))}
        <li className="flex items-center justify-between gap-4 pt-3">
          <div className="min-w-0 text-[13px] leading-[18px]"><p className="font-semibold">Full backup</p><p className="text-muted-foreground">Everything in one file for safe keeping or moving elsewhere. It ignores the dates above and holds links to photos, not the photos.</p></div>
          <Download busy={busy === "backup"} disabled={busy !== null} onClick={() => void run("backup")}>Download backup</Download>
        </li>
      </ul>
    </Card>
  );
}

export function Exports() {
  const { isSuperAdmin } = useAuth();
  const a = useAccountsDownloads();
  const [codes, setCodes] = useState(false);
  const { summary, period, busy, progress, ready } = a;
  const failed = a.query.isError && !a.data;
  const settingsFailed = a.settingsQuery.isError && !a.settings;
  const working = busy !== null;
  return (
    <Page
      title={failed ? "Exports" : exportHeadline(a)} detail="Files for your accountant, for Xero or to keep. Nothing is sent anywhere from here."
      missing={[
        ...(settingsFailed ? [{ text: "Your invoice settings couldn't be loaded, so the accounts files are off for now.", retry: a.settingsQuery.refetch }] : []),
        ...(a.query.isError && a.data ? [{ text: "These figures couldn't be refreshed. They are the last ones that loaded.", retry: a.query.refetch }] : []),
      ]}
      tools={<Pick label="Period" value={a.presetIndex} onChange={a.setPresetIndex} options={[...a.presets.map((p, i) => [String(i), p.label] as const), [CUSTOM, "Choose dates"] as const]} />}
    >
      {a.presetIndex === CUSTOM && (
        <div>
          <div className="grid max-w-[340px] grid-cols-2 gap-3">
            <Field type="date" label="Accounts from" value={a.customFrom} onChange={a.setCustomFrom} />
            <Field type="date" label="Accounts to" value={a.customTo} onChange={a.setCustomTo} />
          </div>
          {!period && <p role="alert" className={cn("mt-2 text-[13px]", TONE.danger)}>Choose a start date that is on or before the end date.</p>}
        </div>
      )}
      <div className="grid items-start gap-4 min-[1240px]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
        <div className="min-w-0 space-y-4">
          <Card title="For your accountant" side={period && <span className="text-xs text-muted-foreground">{ukDate(period.from)} to {ukDate(period.to)}</span>}>
            <p className={cn("mb-3", WORDS)}>One ZIP file with a summary workbook, the sales and expenses lists and the Xero files.</p>
            <div className="mb-3.5 flex flex-wrap gap-x-5 gap-y-2">
              <Tick on={a.includePdfs} onChange={a.setIncludePdfs}>Add the invoice PDFs</Tick>
              <Tick on={a.includeReceipts} onChange={a.setIncludeReceipts}>Add the receipts</Tick>
            </div>
            <Download main busy={busy === "pack"} disabled={!ready || working} onClick={() => void a.downloadPack()}>Download accounts pack</Download>
            {busy === "pack" && !!progress && progress.total > 0 && (
              <div className="mt-3 space-y-1">
                <Progress value={(progress.done / progress.total) * 100} aria-label="Building the accounts pack" className="h-2" />
                <p className="text-xs text-muted-foreground">{progress.done} of {progress.total} files. {progress.label}</p>
              </div>
            )}
          </Card>
          <Card title="For Xero">
            <p className={cn("mb-3", WORDS)}>Load each period into Xero once, because a second time makes duplicates. Invoices arrive there as drafts, so don't send them again from Xero.</p>
            <div className="flex flex-wrap gap-2">
              <Download busy={busy === "xero-sales"} disabled={!ready || working} onClick={a.downloadXeroSales}>Download sales invoices</Download>
              <Download busy={busy === "xero-bills"} disabled={!ready || working} onClick={a.downloadXeroBills}>Download bills from expenses</Download>
              <Button type="button" size="sm" variant="ghost" className="text-[13px] font-semibold text-primary" aria-expanded={codes} onClick={() => setCodes(!codes)}>{codes ? "Hide account codes" : "Account codes and tax rates"}</Button>
            </div>
            <p className="mt-3 text-xs text-muted-foreground">If your bank feeds into Xero, the same purchases arrive from the bank too. Match them to these bills instead of adding them again.</p>
            {codes && <XeroSettings a={a} />}
          </Card>
          <RecordsCard everyone={isSuperAdmin} />
        </div>
        <div className="min-w-0 space-y-4">
          {failed ? <Failed noun="the accounts figures" retry={a.query.refetch} /> : !period ? null : !summary ? <Loading rows={4} row="h-6" /> : (
            <Card title={period.label === "Custom period" ? "These dates" : period.label}>
              <dl className="space-y-2">
                <Pair label="Income before VAT">{formatGbp(summary.income)}</Pair>
                <Pair label="Expenses">{formatGbp(summary.expenses)}</Pair>
                {summary.expensesRecharged > 0 && <Pair label="Of that, charged to clients">{formatGbp(summary.expensesRecharged)}</Pair>}
                <Pair label="Income less expenses">{formatGbp(summary.profit)}</Pair>
              </dl>
              <p className="mt-2 text-xs text-muted-foreground">Only what is recorded in Axentra. Driver pay and other costs are not taken off.</p>
              <dl className="mt-3 border-t pt-3"><Pair label="Unpaid today, any date" tone={summary.outstanding > 0 ? "warning" : undefined}>{formatGbp(summary.outstanding)}</Pair></dl>
              <div className="mt-3 border-t pt-3">
                <Facts>
                  <Fact tone={summary.draftsExcluded ? "alert" : "ok"}>{summary.draftsExcluded ? `${plural(summary.draftsExcluded, "draft invoice")} not counted. Mark any you have sent.` : "No draft invoices left out"}</Fact>
                  <Fact tone={summary.expensesWithoutReceipt ? "alert" : "ok"}>{summary.expensesWithoutReceipt ? `${plural(summary.expensesWithoutReceipt, "expense")} with no receipt` : "Every expense has a receipt"}</Fact>
                </Facts>
                {(summary.draftsExcluded > 0 || summary.expensesWithoutReceipt > 0) && <div className="mt-3 flex flex-wrap gap-2">{summary.draftsExcluded > 0 && <Go to="/control/invoice-prep">Open Invoice Prep</Go>}{summary.expensesWithoutReceipt > 0 && <Go to="/control/finance">Open Finance</Go>}</div>}
              </div>
            </Card>
          )}
          {a.vat && a.settings && !a.settings.vatRegistered && <VatCard vat={a.vat} />}
        </div>
      </div>
    </Page>
  );
}
