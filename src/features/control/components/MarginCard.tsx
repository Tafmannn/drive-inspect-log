import { displayJobNumber } from "@/lib/displayJobNumber";
import { Link } from "react-router-dom";
import type { ProfitabilityRow } from "../hooks/useControlProfitabilityData";
import { leftText } from "../desktop/money/profit";
import { formatGbp } from "@/lib/formatDisplay";

export function MarginCard({ row, href }: Readonly<{ row: ProfitabilityRow; href: string }>) {
  const margin = leftText(row);
  const items = [
    ["Job price", row.priceMissing ? null : row.revenue - row.rechargedRevenue],
    ["Recharged expenses", row.rechargedRevenue],
    ["Total revenue", row.priceMissing ? null : row.revenue],
    ["Logged expenses", row.loggedExpenses],
    ["Driver pay", row.driverCost],
    ["Known costs", row.cost],
  ] as const;
  return <article className="min-w-0 overflow-hidden rounded-xl border bg-card">
    <div className="flex flex-wrap justify-between gap-2 p-3">
      <div className="min-w-0 break-words">
        <Link className="inline-flex min-h-11 items-center gap-2 font-semibold text-primary" to={href}>
          {displayJobNumber(row.jobNumber, row.vehicleReg)} · {row.vehicleReg}
        </Link>
        <p className="text-sm">{row.clientName || "No client"}</p>
        <p className="text-xs text-muted-foreground">{row.driverName || "Driver unknown"} · {new Date(row.completedAt).toLocaleDateString("en-GB", { timeZone: "Europe/London" })}</p>
      </div>
      <div className="py-1">
        <p className="text-xs text-muted-foreground">{row.costIncomplete ? "Provisional margin" : "Margin"}</p>
        <p className={margin.tone === "danger" ? "font-semibold text-destructive" : "font-semibold tabular-nums"}>{margin.main}</p>
        {margin.sub && <p className="text-xs">{margin.sub}</p>}
      </div>
    </div>
    {row.priceMissing && <p className="px-3 pb-2 text-sm text-warning">No job price. Excluded from totals.</p>}
    {row.costIncomplete && <p className="px-3 pb-2 text-sm text-warning">{row.costReason || "Costs need review."}</p>}
    <details className="border-t bg-muted/30 px-3 text-sm">
      <summary className="min-h-11 cursor-pointer py-3 font-medium">View calculation</summary>
      <dl className="space-y-2 pb-3">{items.map(([name, amount]) =>
        <div key={name} className="flex flex-wrap justify-between gap-1">
          <dt>{name}</dt><dd className="font-medium tabular-nums">{amount == null ? "Unknown" : formatGbp(amount)}</dd>
        </div>)}</dl>
    </details>
  </article>;
}
