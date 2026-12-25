/** What was recorded on each day: first and last entry, jobs, miles and expenses. */
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { downloadTimesheet, formatTime, useTimesheetData } from "@/hooks/useTimesheets";
import { formatGbp } from "@/lib/formatDisplay";
import { quiet } from "../JobAdvice";
import { plural } from "../planTime";
import { Choice, Failed, Loading, Page, TableCard } from "../platform/parts";
import { useToday } from "../platform/usePlatform";
import { dayText } from "../platform/when";

const RANGES = [["7", "7 days"], ["14", "14 days"], ["30", "30 days"]] as const;

export function WorkDays() {
  const { today } = useToday();
  const [range, setRange] = useState<"7" | "14" | "30">("7");
  const { data: rows, isError, refetch } = useTimesheetData(Number(range));
  const [picked, setPicked] = useState<string | null>(null);
  const sum = (key: "totalMileage" | "totalExpenses") => (rows ?? []).reduce((n, r) => n + r[key], 0);
  return (
    <Page
      title={!rows ? "Timesheets" : rows.length ? `Work recorded on ${plural(rows.length, "day")} of the last ${range}` : `Nothing recorded in the last ${range} days`}
      detail={rows?.length ? `${sum("totalMileage").toLocaleString("en-GB")} miles between the readings at collection and delivery, and ${formatGbp(sum("totalExpenses"))} of expenses.` : "The whole organisation together, not each driver."}
      missing={isError && rows ? [{ text: "These days couldn't be refreshed. They are the last ones that loaded.", retry: refetch }] : []}
      tools={<><Choice<"7" | "14" | "30"> label="Period" options={RANGES} value={range} onChange={setRange} /><Button type="button" size="sm" variant="outline" className={quiet} disabled={!rows?.length || isError} onClick={() => rows && downloadTimesheet(rows, Number(range))}>Download spreadsheet</Button></>}
    >
      {isError && !rows ? <Failed noun="timesheets" retry={refetch} /> : !rows ? <Loading rows={6} row="h-9" /> : (
        <TableCard
          title="Day by day" side="Everyone together" rows={rows} rowId={(r) => r.date} name={(r) => dayText(r.date, today)} selected={picked} onSelect={setPicked} empty="No activity in this period."
          foot={<span className="text-muted-foreground">The times are the first and last entries made in Axentra that day, not hours worked. Miles only count jobs with both readings.</span>}
          columns={[
            { label: "Day", cell: (r) => <span className="font-semibold">{dayText(r.date, today).replace(/^./, (c) => c.toUpperCase())}</span> },
            { label: "First entry", width: "w-[16%]", cell: (r) => r.firstActivity ? formatTime(r.firstActivity) : <span className="text-muted-foreground">None</span> },
            { label: "Last entry", width: "w-[16%]", cell: (r) => r.lastActivity ? formatTime(r.lastActivity) : <span className="text-muted-foreground">None</span> },
            { label: "Jobs", width: "w-[12%]", cell: (r) => r.totalJobs || <span className="text-muted-foreground">None</span> },
            { label: "Miles", width: "w-[14%]", cell: (r) => r.totalMileage ? r.totalMileage.toLocaleString("en-GB") : <span className="text-muted-foreground">No readings</span> },
            { label: "Expenses", width: "w-[16%]", cell: (r) => formatGbp(r.totalExpenses) },
          ]}
        />
      )}
    </Page>
  );
}
