import { PaySummary } from "./PaySummary";
import { useState } from "react";
import { ControlSection } from "@/features/control/components/shared/ControlShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAction } from "../usePayAction";
import { downloadFinanceCsv,moneyAmount } from "../financeFormat";
import { driverName,londonDate,monthStart,payRpc,readableState,type Driver,type ContributionReport,type ContributionAmounts } from "../workspaceApi";
import { ActionButton,ActionFeedback,Cell,DriverSelect,Empty,Field,Notice,Table } from "./PayShared";

const GBP={currency:"GBP",currency_exponent:2,gross_minor:"0"};
function Values({row}:{row:ContributionAmounts}) {
 return <><Cell>{moneyAmount(GBP,row.revenue_minor)}</Cell><Cell>{moneyAmount(GBP,row.remuneration_minor)}</Cell><Cell>{moneyAmount(GBP,row.expenses_minor)}</Cell><Cell>{moneyAmount(GBP,row.contribution_minor)}</Cell></>;
}
function Results({report,drivers}:{report:ContributionReport;drivers:Driver[]}) {
 const [driver,setDriver]=useState("");
 const lines=report.lines.filter(r=>!driver||r.driver_profile_id===driver);
 const totals=report.totals;
 const revenue=Number(totals.revenue_minor);
 const calculated=revenue>0 ? (100*Number(totals.contribution_minor)/revenue).toFixed(1)+"%" : "Unavailable";
 const margin=totals.jobs_with_issues?"Review required":calculated;
 const name=(id:string|null)=>id?driverName(drivers,id):"Unallocated";
 return <div className="space-y-3">
 <PaySummary kind="profit" label="Provisional contribution margin" value={margin}>
   Company estimate · {totals.jobs} {totals.jobs===1?"job":"jobs"}
   {!totals.jobs_with_issues&&revenue>0&&Number(totals.contribution_minor)>=0&&Number(totals.expenses_minor)>=0&&Number(totals.remuneration_minor)>=0&&
    <div className="pay-bar" aria-hidden="true">{[totals.remuneration_minor,totals.expenses_minor,totals.contribution_minor].map((v,i)=><span key={i} style={{flex:Number(v)}}/>)}</div>}
 </PaySummary>
 {report.totals.jobs_with_issues>0&&<Notice error>{report.totals.jobs_with_issues} of {report.totals.jobs} jobs have unresolved inputs. Displayed money is the known portion only; contribution is not final profit.</Notice>}
 <Table headers={["Scope","Job revenue","Remuneration","Expenses","Known contribution","Jobs with issues"]}>
 <tr className="font-semibold"><Cell>Company total · {report.totals.jobs} jobs</Cell><Values row={report.totals}/><Cell>{report.totals.jobs_with_issues}</Cell></tr>
 {report.rows.map(r=><tr key={r.driver_profile_id??"unallocated"}><Cell>{name(r.driver_profile_id)}</Cell><Values row={r}/><Cell>{r.jobs_with_issues}</Cell></tr>)}
 </Table>
 <DriverSelect drivers={drivers} value={driver} onChange={setDriver} all/>
 {lines.length?<Table headers={["Job reference","Driver","Revenue","Remuneration","Expenses","Known contribution","Review issues"]}>{lines.map(r=><tr key={r.job_id+":"+r.driver_profile_id}><Cell>{r.job_reference||"Reference unavailable"}</Cell><Cell>{name(r.driver_profile_id)}</Cell><Values row={r}/><Cell>{r.issues.map(i=>readableState(i)).join("; ")||"—"}</Cell></tr>)}</Table>:<Empty>No matching job allocations.</Empty>}
 <Button variant="outline" onClick={()=>downloadFinanceCsv("driver-job-contribution-GBP.csv",[
 ["Job reference","Job ID","Driver","Revenue minor GBP","Remuneration minor GBP","Expenses minor GBP","Known contribution minor GBP","Review issues"],
 ...lines.map(r=>[r.job_reference??"",r.job_id,name(r.driver_profile_id),r.revenue_minor,r.remuneration_minor,r.expenses_minor,r.contribution_minor,r.issues.join("; ")])
 ])}>Download job contribution CSV</Button>
 </div>;
}
export function ProfitabilityPanel({org,drivers}:{org:string;drivers:Driver[]}) {
 const [from,setFrom]=useState(()=>monthStart(londonDate())),[to,setTo]=useState(londonDate),[report,setReport]=useState<ContributionReport|null>(null);
 const action=useAction(),scope={p_org_id:org,p_from:from,p_to:to};
 return <ControlSection title="Allocated driver contribution" description="Service-date estimate in GBP before platform fees and overheads. Revenue includes active invoice recharges on completed movements or the approved abort fee. Shared revenue is split by planned road miles. Daily and retainer costs are apportioned equally across their verified work records before date filtering. Unallocated amounts stay in the company total.">
 <div className="grid sm:grid-cols-2 gap-3">
 <Field label="Job contribution from"><Input type="date" value={from} onChange={e=>{setFrom(e.target.value);setReport(null);}}/></Field>
 <Field label="Job contribution to"><Input type="date" max={londonDate()} value={to} onChange={e=>{setTo(e.target.value);setReport(null);}}/></Field>
 </div><div className="my-3"><ActionButton busy={action.busy} disabled={!from||!to||from>to} onClick={()=>void action.run(JSON.stringify(scope),async()=>{setReport(null);setReport(await payRpc("driver_pay_profitability",scope));},"Operational contribution retrieved.")}>Review job contribution</ActionButton><ActionFeedback action={action}/></div>
 {report&&<Results report={report} drivers={drivers}/>}
 </ControlSection>;
}
