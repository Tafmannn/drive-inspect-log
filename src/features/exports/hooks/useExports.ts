/** Runs one export at a time and says how it went. Shared by the phone and desktop screens. */
import { useState } from "react";
import { toast } from "@/hooks/use-toast";
import { exportExpensesCsvSql, exportInspectionsCsvSql, exportJobsCsvSql, type ExportFilters } from "../api/exportQueries";
import { exportJsonBackup } from "../api/jsonBackup";

export type ExportKind = "jobs" | "inspections" | "expenses" | "backup";

export function useExports() {
  const [busy, setBusy] = useState<ExportKind | null>(null);
  const [filters, setFilters] = useState<ExportFilters>({
    dateFrom: undefined,
    dateTo: undefined,
  });

  async function run(kind: ExportKind) {
    setBusy(kind);
    try {
      let count = 0;
      if (kind === "jobs") count = await exportJobsCsvSql(filters);
      else if (kind === "inspections") count = await exportInspectionsCsvSql(filters);
      else if (kind === "expenses") count = await exportExpensesCsvSql(filters);
      else {
        const res = await exportJsonBackup();
        count = Object.values(res.counts).reduce((a, b) => a + b, 0);
      }
      toast({
        title: "Export ready",
        description: `${count.toLocaleString()} record${count === 1 ? "" : "s"} downloaded.`,
      });
    } catch (err) {
      toast({
        title: "Export failed",
        description: err instanceof Error ? err.message : "Unknown error",
        variant: "destructive",
      });
    } finally {
      setBusy(null);
    }
  }

  return { busy, filters, setFilters, run };
}
