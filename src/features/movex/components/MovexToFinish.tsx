/** Accepted Movex jobs waiting for their details, on top of the job queue. Shows nothing when there are none. */
import { Link } from "react-router-dom";
import { ChevronRight } from "lucide-react";
import { dayLabel } from "@/lib/collectionDate";
import { formatGbp } from "@/lib/formatDisplay";
import { needsFinishing, useMovexJobs, type MovexJob } from "../api/movexApi";

export function MovexJobRow({ movex }: { movex: MovexJob }) {
  const price = movex.price ?? movex.net_price;
  return (
    <Link to={`/control/movex/${movex.id}`} className="flex min-h-14 items-center gap-3 px-4 py-2.5 hover:bg-muted/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring">
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-semibold">{movex.from_postcode} to {movex.to_postcode}</span>
        <span className="block text-xs text-muted-foreground">
          {[dayLabel(movex.collection_date), movex.job?.external_job_number, `Movex ${movex.movex_job_id}`].filter(Boolean).join(" · ")}
        </span>
      </span>
      <span className="shrink-0 text-right">
        {price != null && <span className="block text-sm font-semibold tabular-nums">{formatGbp(price)}</span>}
        <span className="block text-xs text-warning">{movex.job ? "Needs details" : "Needs matching"}</span>
      </span>
      <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
    </Link>
  );
}

export function MovexToFinish() {
  // Until the import is set up there is nothing to say here, so a failed read stays quiet.
  const { data } = useMovexJobs();
  const list = (data ?? []).filter((m) => needsFinishing(m)).sort((a, b) => (a.collection_date ?? "").localeCompare(b.collection_date ?? ""));
  if (!list.length) return null;
  return (
    <section aria-labelledby="movex-to-finish" className="overflow-hidden rounded-xl border border-warning/40 bg-card">
      <h2 id="movex-to-finish" className="border-b bg-warning-soft px-4 py-2.5 text-sm font-semibold">
        {list.length === 1 ? "1 Movex job needs its details" : `${list.length} Movex jobs need their details`}
      </h2>
      <ul className="divide-y">{list.map((m) => <li key={m.id}><MovexJobRow movex={m} /></li>)}</ul>
    </section>
  );
}
