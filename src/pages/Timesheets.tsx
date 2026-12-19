import { ListLoadError } from "@/components/ListLoadError";
import { formatGbp } from "@/lib/formatDisplay";
import { AppHeader } from "@/components/AppHeader";
import { BottomNav } from "@/components/BottomNav";
import { DashboardSkeleton } from "@/components/DashboardSkeleton";
import { Button } from "@/components/ui/button";
import { useNavigate } from "react-router-dom";
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { FileDown } from "lucide-react";
import { useState } from "react";

interface TimesheetDay {
  date: string;
  firstActivity: string;
  lastActivity: string;
  totalJobs: number;
  totalMileage: number;
  totalExpenses: number;
}

function useTimesheetData(days: number) {
  return useQuery({
    queryKey: ["timesheets", days],
    queryFn: async () => {
      const since = new Date();
      since.setDate(since.getDate() - days);
      const sinceStr = since.toISOString();

      const { data: logs, error: logsError } = await supabase
        .from("job_activity_log")
        .select("job_id, created_at")
        .gte("created_at", sinceStr)
        .order("created_at", { ascending: true });

      const { data: inspections, error: inspectionsError } = await supabase
        .from("inspections")
        .select("job_id, type, odometer, inspected_at")
        .gte("created_at", sinceStr);

      const { data: expenses, error: expensesError } = await supabase
        .from("expenses")
        .select("date, amount")
        .gte("date", since.toISOString().slice(0, 10));

      if (logsError || inspectionsError || expensesError) throw logsError ?? inspectionsError ?? expensesError;

      const dayMap: Record<string, TimesheetDay> = {};

      for (const log of logs ?? []) {
        const date = new Date(log.created_at).toISOString().slice(0, 10);
        if (!dayMap[date]) {
          dayMap[date] = { date, firstActivity: log.created_at, lastActivity: log.created_at, totalJobs: 0, totalMileage: 0, totalExpenses: 0 };
        }
        if (log.created_at < dayMap[date].firstActivity) dayMap[date].firstActivity = log.created_at;
        if (log.created_at > dayMap[date].lastActivity) dayMap[date].lastActivity = log.created_at;
      }

      const jobsByDay: Record<string, Set<string>> = {};
      for (const log of logs ?? []) {
        const date = new Date(log.created_at).toISOString().slice(0, 10);
        if (!jobsByDay[date]) jobsByDay[date] = new Set();
        jobsByDay[date].add(log.job_id);
      }
      for (const [date, jobs] of Object.entries(jobsByDay)) {
        if (dayMap[date]) dayMap[date].totalJobs = jobs.size;
      }

      const inspByJob: Record<string, { pickup?: number; delivery?: number; date?: string }> = {};
      for (const insp of inspections ?? []) {
        if (!inspByJob[insp.job_id]) inspByJob[insp.job_id] = {};
        if (insp.type === "pickup" && insp.odometer != null) {
          inspByJob[insp.job_id].pickup = insp.odometer;
          inspByJob[insp.job_id].date = insp.inspected_at?.slice(0, 10) ?? undefined;
        }
        if (insp.type === "delivery" && insp.odometer != null) {
          inspByJob[insp.job_id].delivery = insp.odometer;
        }
      }
      for (const info of Object.values(inspByJob)) {
        if (info.pickup != null && info.delivery != null && info.date && dayMap[info.date]) {
          dayMap[info.date].totalMileage += Math.max(0, info.delivery - info.pickup);
        }
      }

      for (const exp of expenses ?? []) {
        const date = exp.date;
        if (dayMap[date]) {
          dayMap[date].totalExpenses += Number(exp.amount);
        } else {
          dayMap[date] = { date, firstActivity: "", lastActivity: "", totalJobs: 0, totalMileage: 0, totalExpenses: Number(exp.amount) };
        }
      }

      return Object.values(dayMap).sort((a, b) => b.date.localeCompare(a.date));
    },
    staleTime: 60_000,
  });
}

function formatTime(iso: string): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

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
    const headers = ["Date", "Start", "End", "Jobs", "Mileage", "Expenses (£)"];
    const csvRows = rows.map(r => [
      r.date, formatTime(r.firstActivity), formatTime(r.lastActivity),
      String(r.totalJobs), String(r.totalMileage), r.totalExpenses.toFixed(2),
    ].join(","));
    const BOM = '\uFEFF';
    const csv = [headers.join(","), ...csvRows].join("\n");
    const blob = new Blob([BOM + csv], { type: "text/csv;charset=utf-8;" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `axentra-timesheet-${range}d.csv`;
    a.click();
    URL.revokeObjectURL(url);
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
