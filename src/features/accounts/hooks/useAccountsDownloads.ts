/** The accounts figures, pack and Xero files for a chosen period. One set of rules for the phone and desktop screens. */
import { useMemo, useState } from "react";
import { toast } from "@/hooks/use-toast";
import { useOrgInvoiceSettings } from "@/features/invoicing/hooks/useInvoiceSettings";
import { downloadBlob } from "@/features/invoicing/api/receiptExport";
import { buildAccountsPack } from "../api/accountsPack";
import { useAccountsData, useXeroConfig } from "./useAccounts";
import {
  buildXeroBillsCsv,
  buildXeroSalesCsv,
  inPeriod,
  periodPresets,
  summarise,
  vatThresholdStatus,
  wasIssued,
  xeroImportableInvoices,
  type Period,
} from "../lib/accountsReports";

function todayIso(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

export const CUSTOM = "custom";

export function useAccountsDownloads() {
  const today = useMemo(todayIso, []);
  const presets = useMemo(() => periodPresets(today), [today]);
  const [presetIndex, setPresetIndex] = useState<string>("0");
  const [customFrom, setCustomFrom] = useState(presets[0].from);
  const [customTo, setCustomTo] = useState(presets[0].to);

  const period: Period | null = useMemo(() => {
    if (presetIndex !== CUSTOM) return presets[Number(presetIndex)] ?? presets[0];
    if (!customFrom || !customTo || customFrom > customTo) return null;
    return { from: customFrom, to: customTo, label: "Custom period" };
  }, [presetIndex, presets, customFrom, customTo]);

  const settingsQuery = useOrgInvoiceSettings();
  const settings = settingsQuery.data;
  const query = useAccountsData(period);
  const { data, isLoading, error } = query;
  const [xero, saveXero, resetXero] = useXeroConfig();

  const [includePdfs, setIncludePdfs] = useState(true);
  const [includeReceipts, setIncludeReceipts] = useState(true);
  const [busy, setBusy] = useState<"pack" | "xero-sales" | "xero-bills" | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number; label: string } | null>(null);

  const summary = useMemo(
    () => (data && period ? summarise(data.invoices, data.expenses, period, today) : null),
    [data, period, today],
  );
  const vat = useMemo(() => (data ? vatThresholdStatus(data.invoices, today) : null), [data, today]);
  const issuedInPeriod = useMemo(
    () => (data && period ? data.invoices.filter((i) => wasIssued(i) && inPeriod(i.issue_date, period)) : []),
    [data, period],
  );
  const ready = !!data && !!period && !!settings;

  const fail = (title: string, err: unknown) =>
    toast({ title, description: err instanceof Error ? err.message : "Unknown error", variant: "destructive" });

  const downloadPack = async () => {
    if (!data || !period || !settings) return;
    setBusy("pack");
    try {
      const pack = await buildAccountsPack({
        period,
        data,
        settings,
        xero,
        includeInvoicePdfs: includePdfs,
        includeReceipts,
        today,
        onProgress: (done, total, label) => setProgress({ done, total, label }),
      });
      downloadBlob(pack.blob, pack.fileName);
      toast(
        pack.problems.length
          ? {
              title: `Accounts pack downloaded — ${pack.problems.length} item${pack.problems.length === 1 ? "" : "s"} missing`,
              description: "See PROBLEMS.txt inside the ZIP.",
              variant: "destructive",
            }
          : {
              title: "Accounts pack downloaded",
              description: `${pack.invoicePdfs} invoice PDF${pack.invoicePdfs === 1 ? "" : "s"}, ${pack.receiptFiles} receipt file${pack.receiptFiles === 1 ? "" : "s"}.`,
            },
      );
    } catch (err) {
      fail("Accounts pack failed", err);
    } finally {
      setBusy(null);
      setProgress(null);
    }
  };

  const downloadXeroSales = () => {
    if (!data || !period) return;
    setBusy("xero-sales");
    try {
      const count = xeroImportableInvoices(issuedInPeriod).length;
      if (count === 0) {
        toast({ title: "Nothing to export", description: "No issued invoices in this period. Drafts are not exported." });
        return;
      }
      // No BOM: an importer may read it as part of the first column header.
      downloadBlob(
        new Blob([buildXeroSalesCsv(issuedInPeriod, xero)], { type: "text/csv;charset=utf-8;" }),
        `xero_sales_invoices_${period.from}_to_${period.to}.csv`,
      );
      toast({ title: "Xero sales file downloaded", description: `${count} invoice${count === 1 ? "" : "s"}. Import as Tax Exclusive.` });
    } catch (err) {
      fail("Xero export failed", err);
    } finally {
      setBusy(null);
    }
  };

  const downloadXeroBills = () => {
    if (!data || !period || !settings) return;
    setBusy("xero-bills");
    try {
      if (data.expenses.length === 0) {
        toast({ title: "Nothing to export", description: "No expenses in this period." });
        return;
      }
      downloadBlob(
        new Blob([buildXeroBillsCsv(data.expenses, xero, settings.vatRegistered)], { type: "text/csv;charset=utf-8;" }),
        `xero_bills_${period.from}_to_${period.to}.csv`,
      );
      toast({
        title: "Xero bills file downloaded",
        description: `${data.expenses.length} expense${data.expenses.length === 1 ? "" : "s"}. Import as Tax Inclusive.`,
      });
    } catch (err) {
      fail("Xero export failed", err);
    } finally {
      setBusy(null);
    }
  };

  return {
    today, presets, presetIndex, setPresetIndex, customFrom, setCustomFrom, customTo, setCustomTo, period,
    settings, settingsQuery, data, isLoading, error, query, xero, saveXero, resetXero,
    includePdfs, setIncludePdfs, includeReceipts, setIncludeReceipts, busy, progress, summary, vat, ready,
    downloadPack, downloadXeroSales, downloadXeroBills,
  };
}
