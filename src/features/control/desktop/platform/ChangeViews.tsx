/** Who changed what, as a list and one at a time in the side panel. */
import type { ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { ShieldCheck } from "lucide-react";
import { withFrom } from "../decisions";
import { Go } from "../job/parts";
import type { Change } from "./changes";
import { TableCard, WasNow } from "./parts";
import { useOrgNames } from "./usePlatform";
import { agoText, momentIn } from "./when";

export function ChangeTable({ title, side, changes, today, nowMs, selected, onSelect, empty, foot }: { title: string; side?: ReactNode; changes: Change[]; today: string; nowMs: number; selected: string | null; onSelect: (id: string) => void; empty?: ReactNode; foot?: ReactNode }) {
  const orgName = useOrgNames();
  return (
    <TableCard
      title={title} side={side} main={2} rows={changes} rowId={(c) => c.id} name={(c) => c.what} selected={selected} onSelect={onSelect} empty={empty} foot={foot}
      columns={[
        { label: "When", width: "w-[112px]", cell: (c) => <time dateTime={c.at} title={momentIn(c.at, today)} className="text-muted-foreground">{agoText(c.at, nowMs, today)}</time> },
        { label: "Who", width: "w-[20%]", cell: (c) => <span className="line-clamp-2 break-words">{c.who}</span> },
        { label: "What changed", cell: (c) => <span className="line-clamp-2 break-words font-semibold">{c.what}</span> },
        { label: "Organisation", width: "w-[22%]", className: "cc-plat__org", cell: (c) => <span className={c.orgId ? "line-clamp-2 break-words" : "text-muted-foreground"}>{c.orgId ? orgName(c.orgId) : "Every organisation"}</span> },
      ]}
    />
  );
}

export function ChangePanel({ change: c, today, nowMs }: { change: Change; today: string; nowMs: number }) {
  const orgName = useOrgNames();
  const { pathname } = useLocation();
  return (
    <>
      <div className="space-y-1 border-b px-5 py-[18px]">
        <p className="text-xs text-muted-foreground"><span className="break-words">{c.who}</span>, <time dateTime={c.at}>{agoText(c.at, nowMs, today).replace(/^(Just|Yesterday)/, (w) => w.toLowerCase())}</time></p>
        <h2 className="break-words text-[17px] font-semibold leading-[23px]">{c.what}</h2>
        {c.orgId && <p className="text-xs text-muted-foreground">{orgName(c.orgId)}</p>}
      </div>
      <div className="space-y-4 px-5 py-[18px]">
        {c.fields.map((f) => <div key={f.label} className="space-y-1.5"><h3 className="text-[13px] font-semibold leading-[18px]">{f.label}</h3><WasNow was={f.was} now={f.now} /></div>)}
        {!c.fields.length && !c.reason && !c.effect && <p className="text-[13px] text-muted-foreground">Nothing more was recorded.</p>}
        {c.reason && <div className="space-y-1"><h3 className="text-[13px] font-semibold leading-[18px]">Reason given</h3><p className="break-words text-[13px] leading-[19px]">{c.reason}</p></div>}
        {c.effect && <p className="flex gap-2 text-[13px] leading-[18px]"><ShieldCheck aria-hidden className="mt-px h-4 w-4 shrink-0 text-warning" />{c.effect}</p>}
        <p className="text-xs text-muted-foreground">Recorded {momentIn(c.at, today)}</p>
        {c.open && <Go to={withFrom(c.open.to, pathname)}>{c.open.label}</Go>}
      </div>
    </>
  );
}
