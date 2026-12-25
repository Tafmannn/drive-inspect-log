import { ListLoadError } from "@/components/ListLoadError";
import { formatGbp } from "@/lib/formatDisplay";
import { AppHeader } from "@/components/AppHeader";
import { BottomNav } from "@/components/BottomNav";
import { DashboardSkeleton } from "@/components/DashboardSkeleton";
import { Button } from "@/components/ui/button";
import { useNavigate } from "react-router-dom";
import { downloadTimesheet, formatTime, useTimesheetData } from "@/hooks/useTimesheets";
import { FileDown } from "lucide-react";
import { useState } from "react";

function formatDate(dateStr: string): string {
  const d = new Date(dateStr + "T00:00:00");
  return d.toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short" });
}

export const Timesheets = () => {
  const navigate = useNavigate();
  const [range, setRange] = useState(7);
  const { data: rows, isLoading, isError, refetch } = useTimesheetData(range);

  const totalMileage = rows?.reduce((s, r) => s + r.totalMileage, 0) ?? 0;
  const totalJobs = rows?.reduce((s, r) => s + r.totalJobs, 0) ?? 0;
  const totalExpenses = rows?.reduce((s, r) => s + r.totalExpenses, 0) ?? 0;

  const exportCsv = () => {
    if (!rows) return;
    downloadTimesheet(rows, range);
  };

  return (
    <div className="min-h-screen bg-background pb-20">
      <AppHeader title="Timesheets" showBack onBack={() => navigate("/admin")}>
        <Button size="sm" variant="ghost" onClick={exportCsv} disabled={!rows || isError} className="min-h-[44px] min-w-[44px]">
          <FileDown className="w-5 h-5 stroke-[2] mr-1" /> CSV
        </Button>
      </AppHeader>

      <div className="p-4 max-w-2xl mx-auto space-y-4">
        <div className="flex gap-2">
          {[7, 14, 30].map(d => (
            <Button key={d} size="sm" variant={range === d ? "default" : "outline"} onClick={() => setRange(d)} className="min-h-[44px] rounded-lg">
              {d} days
            </Button>
          ))}
        </div>

        {/* Summary */}
        <div className="p-4 rounded-xl bg-card border border-border shadow-sm">
          <div className="grid grid-cols-3 gap-4 text-center">
            <div>
              <p className="text-xl font-semibold text-foreground tabular-nums">{rows ? totalJobs : "—"}</p>
              <p className="text-[13px] text-muted-foreground">Total Jobs</p>
            </div>
            <div>
              <p className="text-xl font-semibold text-foreground tabular-nums">{rows ? totalMileage.toLocaleString("en-GB") : "—"}</p>
              <p className="text-[13px] text-muted-foreground">Miles</p>
            </div>
            <div>
              <p className="text-xl font-semibold text-foreground tabular-nums">{rows ? formatGbp(totalExpenses) : "—"}</p>
              <p className="text-[13px] text-muted-foreground">Expenses</p>
            </div>
          </div>
        </div>

        {isError && !rows ? <ListLoadError noun="timesheets" onRetry={refetch} /> : isLoading ? (
          <DashboardSkeleton />
        ) : rows && rows.length > 0 ? (
          <div className="space-y-3">
            {rows.map(row => (
              <div key={row.date} className="p-4 rounded-xl bg-card border border-border shadow-sm">
                <div className="flex justify-between items-center">
                  <div>
                    <p className="text-base font-medium text-foreground">{formatDate(row.date)}</p>
                    <p className="text-[13px] text-muted-foreground">
                      {formatTime(row.firstActivity)} – {formatTime(row.lastActivity)}
                    </p>
                  </div>
                  <div className="text-right">
                    <p className="text-sm font-medium text-foreground tabular-nums">{row.totalJobs} jobs • {row.totalMileage} mi</p>
                    <p className="text-[13px] text-muted-foreground tabular-nums">£{row.totalExpenses.toFixed(2)}</p>
                  </div>
                </div>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-center text-sm text-muted-foreground py-8">No activity in this period</p>
        )}
      </div>
      <BottomNav />
    </div>
  );
};
