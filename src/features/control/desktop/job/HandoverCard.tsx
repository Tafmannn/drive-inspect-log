/** Readings and checklist at pickup beside the same at delivery. What changed is on show; what matched is folded away. */
import { cn } from "@/lib/utils";
import { handoverRows, type HandoverRow } from "./handover";
import type { JobFacts } from "./jobFacts";
import { Card } from "./parts";

const ENDS = ["pickup", "delivery"] as const;
type End = (typeof ENDS)[number];

const Table = ({ rows, ends, head }: { rows: HandoverRow[]; ends: End[]; head?: boolean }) => (
  <table className="w-full table-fixed text-[13px] leading-[19px]">
    <colgroup><col className="w-[22%]" />{ends.map((e) => <col key={e} className={ends.length > 1 ? "w-[24%]" : undefined} />)}{ends.length > 1 && <col />}</colgroup>
    {head && ends.length > 1 && (
      <thead><tr className="text-left text-xs text-muted-foreground"><td /><th className="pb-2 font-normal">Pickup</th><th className="pb-2 font-normal">Delivery</th><th className="pb-2 font-normal">Difference</th></tr></thead>
    )}
    <tbody>
      {rows.map((row, i) => (
        <tr key={row.key} className={cn((i > 0 || (head && ends.length > 1)) && "border-t")}>
          <th scope="row" className="py-2 pr-3 text-left font-normal text-muted-foreground">{row.label}</th>
          {ends.map((e) => <td key={e} className={cn("break-words py-2 pr-3 tabular-nums", row[e] == null && "text-muted-foreground")}>{row[e] ?? "Blank"}</td>)}
          {ends.length > 1 && <td className={cn("py-2", row.tone === "look" ? "font-semibold text-warning-strong" : row.tone === "none" && "text-muted-foreground")}>{row.note}</td>}
        </tr>
      ))}
    </tbody>
  </table>
);

export function HandoverCard({ facts }: { facts: JobFacts }) {
  const { main, rest } = handoverRows(facts);
  if (!main.length) return null;
  const ends = ENDS.filter((e) => facts[e]);
  const notes = ENDS.map((e) => [e, facts[e]?.notes?.trim()] as const).filter(([, text]) => text);
  return (
    <Card title={ends.length > 1 ? "Pickup against delivery" : `Readings at ${ends[0]}`}>
      <Table rows={main} ends={ends} head />
      {rest.length > 0 && (
        <details className="group border-t">
          <summary className="cursor-pointer list-none pt-3 text-[13px] font-semibold text-primary hover:underline [&::-webkit-details-marker]:hidden">
            <span className="group-open:hidden">Show {rest.length} more from the checklist</span><span className="hidden group-open:inline">Hide the checklist</span>
          </summary>
          <div className="mt-2"><Table rows={rest} ends={ends} /></div>
        </details>
      )}
      {notes.map(([at, text]) => (
        <p key={at} className="mt-3 whitespace-pre-wrap break-words rounded-[10px] bg-muted/60 px-3.5 py-2.5 text-[13px] leading-[19px]"><span className="font-semibold">Driver's note at {at}: </span>{text}</p>
      ))}
    </Card>
  );
}
