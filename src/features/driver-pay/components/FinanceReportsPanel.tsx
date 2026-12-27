import { ukDate } from "@/lib/formatDisplay";
import { moneyTotals } from "../financeFormat";
import { PaySummary } from "./PaySummary";
import { PaidOutsideReport } from "./PaidOutside";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ControlSection } from "@/features/control/components/shared/ControlShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAction } from "../usePayAction";
import { downloadFinanceCsv, moneyAmount } from "../financeFormat";
import { driverName, formatMinor, londonDate, monthStart, payRpc, readableState, type CloseReview, type Driver, type FinanceRow, type FinanceReport } from "../workspaceApi";
import { ActionButton, ActionFeedback, Cell, DriverSelect, Empty, Field, LoadState, ReasonFields, Table } from "./PayShared";
import { Confirm } from "./SettlementLedger";
import { AccountingPackagesPanel } from "./AccountingPackagesPanel";

function AccountRows({rows}:{rows:FinanceRow[]}) {
 if(!rows.length)return <Empty>No approved finance transactions in the selected dates.</Empty>;
 return <Table headers={["Date basis","Logical account","Currency","Net","VAT","Gross / cash"]}>{rows.map(r=><tr key={[r.basis,r.account,r.currency,r.currency_exponent].join(":")}><Cell>{readableState(r.basis)}</Cell><Cell>{readableState(r.account)}</Cell><Cell>{r.currency}</Cell><Cell>{r.net_minor===null?"—":moneyAmount(r,r.net_minor)}</Cell><Cell>{r.vat_minor===null?"—":moneyAmount(r,r.vat_minor)}</Cell><Cell>{formatMinor(r)}</Cell></tr>)}</Table>;
}
function AccountingExport({org}:{org:string}) {
 const [from,setFrom]=useState(()=>monthStart(londonDate())),[to,setTo]=useState(londonDate),[report,setReport]=useState<FinanceReport|null>(null);
 const review=useAction(),scope={p_org_id:org,p_from:from,p_to:to};
 return <ControlSection title="Accounting export" description="Approved obligations and external cash, aggregated by logical account and currency. No driver identifiers. Map the accounts with your accountant before import.">
 <div className="grid sm:grid-cols-2 gap-3"><Field label="Report from"><Input type="date" value={from} onChange={e=>{setFrom(e.target.value);setReport(null);}}/></Field><Field label="Report to"><Input type="date" max={londonDate()} value={to} onChange={e=>{setTo(e.target.value);setReport(null);}}/></Field></div>
 <div className="my-3"><ActionButton busy={review.busy} disabled={!from||!to||from>to} onClick={()=>void review.run(JSON.stringify(scope),async()=>{setReport(null);setReport(await payRpc("driver_pay_finance_export",scope));},"Approved finance totals retrieved.")}>Review account totals</ActionButton><ActionFeedback action={review}/></div>
 {report&&<><AccountRows rows={report.rows}/><Button className="mt-3" variant="outline" onClick={()=>downloadFinanceCsv("driver-finance-accounts.csv",[["From","To","Date basis","Logical account","Currency","Exponent","Net minor","VAT minor","Gross minor"],...report.rows.map(r=>[report.from,report.to,r.basis,r.account,r.currency,r.currency_exponent,r.net_minor,r.vat_minor,r.gross_minor])])}>Download account totals CSV</Button></>}
 </ControlSection>;
}
function ClosePeriod({org,refresh}:{org:string;refresh:()=>void}) {
 const [end,setEnd]=useState(()=>monthStart(londonDate())),[preview,setPreview]=useState<CloseReview|null>(null),[reason,setReason]=useState(""),[confirmed,setConfirmed]=useState(false);
 const review=useAction(),action=useAction(refresh),scope={p_org_id:org,p_ends_before:end};
 return <ControlSection title="Close accounting month" description="Super admin only. The previous month must be complete; any unpaid or held approved settlement for that period blocks closure.">
 <Field label="Month end (exclusive first day of next month)"><Input type="date" max={monthStart(londonDate())} value={end} onChange={e=>{setEnd(e.target.value);setPreview(null);setConfirmed(false);}}/></Field>
 <div className="my-3"><ActionButton busy={review.busy} disabled={!end} onClick={()=>void review.run(end,async()=>{setPreview(null);setConfirmed(false);setPreview(await payRpc("driver_pay_review_finance_close",scope));},"Period close reviewed.")}>Review period close</ActionButton><ActionFeedback action={review}/></div>
 {preview&&<div className="space-y-3"><p className="text-sm">Unpaid settlements: <strong>{preview.unpaid_count}</strong> · Held settlements: <strong>{preview.held_count}</strong> · Reconciliation differences: <strong>{preview.imbalance_count}</strong></p><AccountRows rows={preview.rows}/><ReasonFields reason={reason} setReason={setReason}/><Confirm checked={confirmed} change={setConfirmed}>I have reconciled the month and checked the accounting totals. Closure is irreversible through this interface.</Confirm>
 <ActionButton busy={action.busy} disabled={!confirmed||!reason.trim()||preview.unpaid_count>0||preview.held_count>0||preview.imbalance_count>0} onClick={()=>void action.run(JSON.stringify([scope,preview.fingerprint,reason]),id=>payRpc("driver_pay_close_finance_period",{...scope,p_fingerprint:preview.fingerprint,p_reason:reason,p_request_id:id}),"Finance period closed.")}>Close finance month</ActionButton><ActionFeedback action={action}/></div>}
 </ControlSection>;
}
function InternalExports({org,drivers}:{org:string;drivers:Driver[]}) {
 const [driver,setDriver]=useState(""),[from,setFrom]=useState(()=>monthStart(londonDate())),[to,setTo]=useState(londonDate);
 const earnings=useQuery({queryKey:["driver-pay",org,"finance-earnings",driver,from,to],enabled:!!from&&!!to&&from<=to,queryFn:()=>payRpc("driver_pay_list_earnings",{p_org_id:org,p_driver_profile_id:driver||null,p_from:from,p_to:to})});
 const expenses=useQuery({queryKey:["driver-pay",org,"finance-expenses",driver],queryFn:()=>payRpc("driver_pay_list_expense_reviews",{p_org_id:org,p_driver_profile_id:driver||null})});
 const e=(earnings.data??[]).filter(x=>x.period_end>=from&&x.period_end<=to),r=(expenses.data??[]).filter(x=>x.date>=from&&x.date<=to);
 return <ControlSection title="Internal driver reports" description="Operational dates, including pending/held items for staff review. These totals are not cash or approved accounting exports.">
 <div className="grid sm:grid-cols-3 gap-3"><DriverSelect drivers={drivers} value={driver} onChange={setDriver} all/><Field label="Service from"><Input type="date" value={from} onChange={x=>setFrom(x.target.value)}/></Field><Field label="Service to"><Input type="date" value={to} onChange={x=>setTo(x.target.value)}/></Field></div>
 <LoadState loading={earnings.isLoading||expenses.isLoading} error={earnings.error??expenses.error}/>
 <div className="flex flex-wrap gap-2 mt-3"><Button variant="outline" disabled={!earnings.data||from>to} onClick={()=>downloadFinanceCsv("driver-earnings.csv",[["Driver","Service start","Service end","Type","Currency","Exponent","Gross minor","Eligibility"],...e.map(x=>[driverName(drivers,x.driver_profile_id),x.period_start,x.period_end,x.event_kind,x.currency,x.currency_exponent,x.gross_minor,x.paid_outside?"already_paid_outside_axentra":x.eligibility])])}>Export earnings ({e.length})</Button>
 <Button variant="outline" disabled={!expenses.data||from>to} onClick={()=>downloadFinanceCsv("driver-expenses.csv",[["Driver","Expense date","Category","Recorded amount","Currency","Funding","Status"],...r.map(x=>[driverName(drivers,x.driver_profile_id),x.date,x.category,x.amount,x.currency,x.funded_by,x.state])])}>Export expenses ({r.length})</Button></div>
 </ControlSection>;
}
function ReconciliationPanel({org,drivers}:{org:string;drivers:Driver[]}) {
 const [driver,setDriver]=useState("");
 const query=useQuery({queryKey:["driver-pay",org,"finance-reconciliation",driver],queryFn:()=>payRpc("driver_pay_reconcile_finance",{p_org_id:org,p_driver_profile_id:driver||null})});
 return <ControlSection title="Ledger reconciliation" description="Signed approved obligations less net cash must equal outstanding balances less remaining credits, separately by currency.">
 {query.data&&<PaySummary kind="reports" label="Outstanding balances" value={moneyTotals(query.data.map(r=>({...r,gross_minor:r.outstanding_minor})))}>
   {query.data.length} reconciliation records
 </PaySummary>}
 <DriverSelect drivers={drivers} value={driver} onChange={setDriver} all/><LoadState loading={query.isLoading} error={query.error}/>
 {query.data?.length?<Table headers={["Driver","Obligations","Net external cash","Outstanding","Available credit","Difference"]}>{query.data.map(r=><tr key={r.driver_profile_id+r.currency+r.currency_exponent}><Cell>{driverName(drivers,r.driver_profile_id)}</Cell><Cell>{moneyAmount(r,r.obligations_minor)}</Cell><Cell>{moneyAmount(r,r.cash_minor)}</Cell><Cell>{moneyAmount(r,r.outstanding_minor)}</Cell><Cell>{moneyAmount(r,r.available_credit_minor)}</Cell><Cell>{r.difference_minor==="0"?<span className="text-success">Balanced</span>:<strong className="text-destructive">{moneyAmount(r,r.difference_minor)}</strong>}</Cell></tr>)}</Table>:!query.isLoading&&!query.error&&<Empty>No balances to reconcile.</Empty>}
 </ControlSection>;
}
export function FinanceReportsPanel({org,drivers,refresh,isSuperAdmin}:{org:string;drivers:Driver[];refresh:()=>void;isSuperAdmin:boolean}) {
 const history=useQuery({queryKey:["driver-pay",org,"finance-closes"],queryFn:()=>payRpc("driver_pay_list_finance_closes",{p_org_id:org})});
 return <div className="space-y-4"><ReconciliationPanel org={org} drivers={drivers}/><AccountingExport org={org}/><AccountingPackagesPanel org={org} refresh={refresh} isSuperAdmin={isSuperAdmin}/><PaidOutsideReport org={org} drivers={drivers}/><InternalExports org={org} drivers={drivers}/>{isSuperAdmin&&<ClosePeriod org={org} refresh={refresh}/>}<ControlSection title="Closed accounting periods"><LoadState loading={history.isLoading} error={history.error}/>{history.data?.length?<Table headers={["End date (exclusive)","Closed date"]}>{history.data.map(c=><tr key={c.id}><Cell>{ukDate(c.ends_before)}</Cell><Cell>{ukDate(c.closed_at.slice(0,10))}</Cell></tr>)}</Table>:!history.isLoading&&!history.error&&<Empty>No closed periods.</Empty>}</ControlSection></div>;
}
