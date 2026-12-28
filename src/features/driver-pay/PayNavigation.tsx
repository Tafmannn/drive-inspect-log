import { jobDateIssue } from "@/features/driver-pay/jobDateIssue";
import { londonDate, monthStart } from "./workspaceApi";
import { useState } from "react";
import { CalendarDays, ChartColumnBig, ChevronDown, ChevronRight, Check, ClipboardCheck,
  FilePenLine, Inbox, Landmark, LayoutGrid, PoundSterling, ReceiptText, RefreshCw,
  TrendingUp, Wallet } from "lucide-react";
import { Sheet, SheetContent, SheetTitle, SheetDescription, SheetTrigger } from "@/components/ui/sheet";
import { Input } from "@/components/ui/input";
import "./driverPay.css";

const groups = [
  ["Daily work", ["Overview", "Earnings", "Expenses", "Review inbox"]],
  ["Payments", ["Settlements", "Payment History", "Agreements", "Final settlement"]],
  ["Analysis", ["Reports", "Profitability"]],
] as const;
export type Tab = typeof groups[number][1][number];
const icons = {
  Overview: LayoutGrid, Earnings: PoundSterling, Expenses: ReceiptText, Settlements: Wallet,
  "Payment History": Landmark, Agreements: FilePenLine, Reports: ChartColumnBig,
  "Review inbox": Inbox, "Final settlement": ClipboardCheck, Profitability: TrendingUp,
};
const primary: Tab[] = ["Overview", "Earnings", "Expenses"];


interface Props {
  tab:Tab; select:(next:Tab)=>void; refresh:()=>void; count?:number; refreshing?:boolean;
  from:string; to:string; setFrom:(s:string)=>void; setTo:(s:string)=>void; setRange:(from:string,to:string)=>void;
}
export function PayNavigation({tab,select,refresh,refreshing,count,from,to,setFrom,setTo,setRange}:Props) {
  const [open,setOpen] = useState(false);
  const dated = tab === "Overview" || tab === "Earnings";
  const invalid = jobDateIssue(from, to);
  function item(key:Tab, directory=false) {
    const Icon = icons[key];
    return <button className={directory?"pay-link":undefined} key={key} type="button" aria-label={key} aria-current={key===tab?"page":undefined}
      onClick={()=>{setOpen(false);select(key);}}>
      <Icon aria-hidden="true"/>{key}
      {directory && (key===tab ? <Check/> : <ChevronRight/>)}
    </button>;
  }
  return <>
    <nav aria-label="Driver pay sections" className="pay-nav">
      {primary.map(t=>item(t))}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetTrigger className="pay-more" data-active={!primary.includes(tab)}>More <ChevronDown/></SheetTrigger>
        <SheetContent side="bottom" className="pay-directory motion-reduce:!animate-none [&>button]:min-h-11 [&>button]:min-w-11">
          <SheetTitle>Driver Pay &amp; Settlements</SheetTitle>
          <SheetDescription className="sr-only">Choose a section</SheetDescription>
          {groups.map(([name,items])=><div key={name}><h3>{name}</h3>{items.map(t=>item(t,true))}</div>)}
        </SheetContent>
      </Sheet>
      <div className="pay-wide">{groups.flatMap(([,items])=>items.filter(t=>!primary.includes(t)).map(t=>item(t)))}</div>
    </nav>
    <div className="pay-heading">
      <h2>{tab}</h2>
      <button type="button" aria-label="Open finance review inbox" onClick={()=>select("Review inbox")}>
        <Inbox/>{!!count && <span>{count>=500?"500+":count}</span>}
      </button>
      <button type="button" aria-label="Refresh" title="Refresh" onClick={refresh} aria-busy={refreshing} disabled={refreshing}><RefreshCw className={refreshing?"motion-safe:animate-spin":undefined}/></button>
    </div>
    {dated && <details className="pay-dates">
      <summary><CalendarDays/> {invalid ? "Check job dates" : "Jobs · "+display(from)+" – "+display(to)}<ChevronDown/></summary>
      <div className="flex flex-wrap gap-2">
        <button className="min-h-11 rounded-lg border px-3" type="button" onClick={()=>{
          const today=londonDate();
          setRange(monthStart(today),today);
        }}>Month to date</button>
        <button className="min-h-11 rounded-lg border px-3" type="button" onClick={()=>{
          const end=new Date(monthStart(londonDate())+"T00:00:00Z");
          end.setUTCDate(0);
          const last=end.toISOString().slice(0,10);
          setRange(monthStart(last),last);
        }}>Previous month</button>
      </div>
      <div><label>Jobs from<Input type="date" value={from} onChange={e=>setFrom(e.target.value)}/></label>
      <label>Jobs to<Input type="date" value={to} onChange={e=>setTo(e.target.value)}/></label></div>
    </details>}
    {dated && invalid && <p role="alert">{invalid}</p>}
  </>;
}
function display(value:string) {
  return new Date(value+"T12:00:00Z").toLocaleDateString("en-GB",{day:"numeric",month:"short",year:"numeric",timeZone:"UTC"});
}
