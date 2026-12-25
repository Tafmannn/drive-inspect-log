/** What was recorded each day: activity, mileage and expenses. Shared by the phone and desktop screens. */
import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";

export interface TimesheetDay {
  date: string;
  firstActivity: string;
  lastActivity: string;
  totalJobs: number;
  totalMileage: number;
  totalExpenses: number;
}

export function useTimesheetData(days: number) {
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

export function formatTime(iso: string): string {
  if (!iso) return "—";
  return new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" });
}

/** Saves the days shown as a spreadsheet. */
export function downloadTimesheet(rows: TimesheetDay[], range: number) {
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
}
