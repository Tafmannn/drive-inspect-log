import { ukDate } from "@/lib/formatDisplay";
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { ControlSection } from "@/features/control/components/shared/ControlShell";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useAction } from "../usePayAction";
import { moneyAmount,downloadFinanceCsv } from "../financeFormat";
import { londonDate,payRpc,readableState,type AccountCodes,type AccountingDestination,type AccountingMap,type AccountingPackage,type AccountingPackageReview,type FinanceClose } from "../workspaceApi";
import { ActionButton,ActionFeedback,Cell,Confirm,Empty,Field,LoadState,Notice,ReasonFields,selectClass,Table } from "./PayShared";

const fields: {key:keyof AccountCodes;label:string}[]=[
 {key:"driver_remuneration",label:"Driver remuneration account code"},
 {key:"driver_expense_reimbursements",label:"Expense reimbursement account code"},
 {key:"verified_opening_balance",label:"Opening balance account code"},
 {key:"external_driver_transfers",label:"External payment account code"},
];
const destinations:AccountingDestination[]=["xero","quickbooks","sage","other"];
const blank:AccountCodes={driver_remuneration:"",driver_expense_reimbursements:"",verified_opening_balance:"",external_driver_transfers:""};
const validCode=(v:string)=>/^[A-Za-z0-9][A-Za-z0-9._-]{0,31}$/.test(v);
type Props={org:string;refresh:()=>void;isSuperAdmin:boolean};
function MappingForm({org,current,refresh}:{org:string;current:AccountingMap|null;refresh:()=>void}) {
 const [destination,setDestination]=useState<AccountingDestination>(current?.destination??"xero"),[codes,setCodes]=useState<AccountCodes>(current?.codes??blank),[reference,setReference]=useState(""),[reason,setReason]=useState(""),[confirmed,setConfirmed]=useState(false);
 const action=useAction(refresh),args={p_org_id:org,p_destination:destination,p_codes:codes,p_verified_reference:reference,p_reason:reason};
 return <details className="rounded-md border p-3 space-y-3"><summary className="font-medium cursor-pointer">Configure verified account mapping</summary>
 <p className="text-sm text-muted-foreground">Use your accountant's actual destination codes. These are logical aggregate accounts, not debit/credit journal rules.</p>
 <Field label="Accounting destination"><select className={selectClass} value={destination} onChange={e=>{setDestination(e.target.value as AccountingDestination);setConfirmed(false);}}>{destinations.map(d=><option key={d} value={d}>{d==="xero"?"Xero":d==="quickbooks"?"QuickBooks":d==="sage"?"Sage":"Other"}</option>)}</select></Field>
 <div className="grid sm:grid-cols-2 gap-3">{fields.map(f=><Field key={f.key} label={f.label}><Input maxLength={32} value={codes[f.key]} onChange={e=>{setCodes(old=>({...old,[f.key]:e.target.value}));setConfirmed(false);}}/></Field>)}</div>
 <ReasonFields reason={reason} setReason={setReason} reference={reference} setReference={setReference}/>
 <Confirm checked={confirmed} change={setConfirmed}>I have verified the mapping with the accountant. This configuration does not connect to or post into accounting software.</Confirm>
 <ActionButton busy={action.busy} disabled={!confirmed||!reference.trim()||!reason.trim()||!fields.every(f=>validCode(codes[f.key]))} onClick={()=>void action.run(JSON.stringify(args),id=>payRpc("driver_pay_configure_accounting_map",{...args,p_request_id:id}),"Verified mapping saved.")}>Save verified mapping</ActionButton><ActionFeedback action={action}/>
 </details>;
}
function PackageRows({review}:{review:AccountingPackageReview}) {
 if(!review.rows.length)return <Empty>No approved account transactions in this closed month.</Empty>;
 return <Table headers={["Basis","Mapped code","Logical account","Currency","Net","VAT","Gross / cash"]}>{review.rows.map(r=><tr key={r.basis+r.account+r.currency+r.currency_exponent}>
 <Cell>{readableState(r.basis)}</Cell><Cell>{r.account_code}</Cell><Cell>{readableState(r.account)}</Cell><Cell>{r.currency}</Cell>
 <Cell>{r.net_minor===null?"—":moneyAmount(r,r.net_minor)}</Cell><Cell>{r.vat_minor===null?"—":moneyAmount(r,r.vat_minor)}</Cell><Cell>{moneyAmount(r,r.gross_minor)}</Cell></tr>)}</Table>;
}
function IssuePackage({org,closes,packages,mapping,refresh}:{org:string;closes:FinanceClose[];packages:AccountingPackage[];mapping:AccountingMap|null;refresh:()=>void}) {
 const [close,setClose]=useState(""),[preview,setPreview]=useState<AccountingPackageReview|null>(null),[reason,setReason]=useState(""),[confirmed,setConfirmed]=useState(false);
 const review=useAction(),action=useAction(refresh);
 const available=closes.filter(c=>!packages.some(p=>p.payload.finance_close_id===c.id)),scope={p_org_id:org,p_finance_close_id:close};
 const eligible=available.some(c=>c.id===close)&&!!mapping;
 return <div className="space-y-3">
 <Field label="Closed month"><select className={selectClass} value={close} onChange={e=>{setClose(e.target.value);setPreview(null);setConfirmed(false);}}><option value="">Select closed month</option>{available.map(c=><option key={c.id} value={c.id}>Month ending before {ukDate(c.ends_before)}</option>)}</select></Field>
 <ActionButton busy={review.busy} disabled={!eligible} onClick={()=>void review.run(close,async()=>{setPreview(null);setConfirmed(false);setPreview(await payRpc("driver_pay_review_accounting_package",scope));},"Closed-month package reviewed.")}>Review accounting package</ActionButton><ActionFeedback action={review}/>
 {preview&&<div className="space-y-3"><p className="text-sm">Mapping version {preview.mapping_revision} · {preview.destination} · {ukDate(preview.from)} to {ukDate(preview.to)}</p><PackageRows review={preview}/>
 <ReasonFields reason={reason} setReason={setReason}/><Confirm checked={confirmed} change={setConfirmed}>Issue one immutable, approved aggregate package for this closed month. No upload or journal posting occurs.</Confirm>
 <ActionButton busy={action.busy} disabled={!eligible||preview.mapping_id!==mapping?.id||!confirmed||!reason.trim()} onClick={()=>void action.run(JSON.stringify([scope,preview.fingerprint,reason]),async id=>{await payRpc("driver_pay_issue_accounting_package",{...scope,p_fingerprint:preview.fingerprint,p_reason:reason,p_request_id:id});setPreview(null);setConfirmed(false);setClose("");},"Accounting package issued; not uploaded.")}>Issue accounting package</ActionButton></div>}<ActionFeedback action={action}/>
 {!available.length&&<Empty>No unissued closed months.</Empty>}
 </div>;
}
function DownloadPackage({item}:{item:AccountingPackage}) {
 const p=item.payload;
 return <Button variant="outline" onClick={()=>downloadFinanceCsv("driver-accounting-"+p.from+"-"+item.id+".csv",[
 ["Package ID","Period start","Period end","Destination","Mapping revision","Basis","Logical account","Account code (text)","Currency","Exponent","Net minor","VAT minor","Gross minor","Review fingerprint"],
 ...p.rows.map(r=>[item.id,p.from,p.to,p.destination,p.mapping_revision,r.basis,r.account,r.account_code,r.currency,r.currency_exponent,r.net_minor,r.vat_minor,r.gross_minor,p.fingerprint])
 ])}>Download mapped CSV</Button>;
}
function HandoffForm({org,item,refresh}:{org:string;item:AccountingPackage;refresh:()=>void}) {
 const [date,setDate]=useState(londonDate),[reference,setReference]=useState(""),[reason,setReason]=useState(""),[confirmed,setConfirmed]=useState(false);
 const action=useAction(refresh),args={p_org_id:org,p_package_id:item.id,p_handed_off_on:date,p_external_reference:reference,p_reason:reason};
 if(item.handoff)return <p className="text-sm text-muted-foreground">External handoff recorded: {ukDate(item.handoff.handed_off_on)} · {item.handoff.external_reference}</p>;
 return <details className="border rounded-md p-3 space-y-2"><summary className="font-medium cursor-pointer">Record independently verified external handoff</summary>
 <Field label="Handoff date"><Input type="date" min={item.issued_at.slice(0,10)} max={londonDate()} value={date} onChange={e=>{setDate(e.target.value);setConfirmed(false);}}/></Field>
 <Field label="Unique external handoff reference"><Input maxLength={200} value={reference} onChange={e=>{setReference(e.target.value);setConfirmed(false);}}/></Field><ReasonFields reason={reason} setReason={setReason}/>
 <Confirm checked={confirmed} change={setConfirmed}>I verified the actual handoff outside this application and checked for duplicate import.</Confirm>
 <ActionButton busy={action.busy} disabled={!date||!reference.trim()||!reason.trim()||!confirmed} onClick={()=>void action.run(JSON.stringify(args),id=>payRpc("driver_pay_confirm_accounting_handoff",{...args,p_request_id:id}),"External handoff recorded.")}>Confirm external handoff</ActionButton><ActionFeedback action={action}/>
 </details>;
}
export function AccountingPackagesPanel({org,refresh,isSuperAdmin}:Props) {
 const map=useQuery({queryKey:["driver-pay",org,"accounting-mapping"],queryFn:()=>payRpc("driver_pay_current_accounting_map",{p_org_id:org})});
 const closes=useQuery({queryKey:["driver-pay",org,"finance-closes"],queryFn:()=>payRpc("driver_pay_list_finance_closes",{p_org_id:org})});
 const packages=useQuery({queryKey:["driver-pay",org,"accounting-packages"],queryFn:()=>payRpc("driver_pay_list_accounting_packages",{p_org_id:org})});
 return <ControlSection title="Mapped monthly accounting packages" description="One package per fully closed month, with verified account codes and no driver identifiers. This is a neutral CSV for accountant review, not an import-ready journal. Import codes as text, including leading zeroes.">
 <div className="space-y-3"><LoadState loading={map.isLoading||closes.isLoading||packages.isLoading} error={map.error??closes.error??packages.error}/>
 {map.data?<p className="text-sm">Current destination: <strong>{map.data.destination}</strong> · mapping version {map.data.revision}</p>:!map.isLoading&&!map.error&&<Notice error>No verified account mapping configured.</Notice>}
 {isSuperAdmin&&map.isSuccess&&<MappingForm key={map.data?.id??"new"} org={org} current={map.data??null} refresh={refresh}/>}
 {closes.data&&packages.data&&<IssuePackage org={org} closes={closes.data} packages={packages.data} mapping={map.data??null} refresh={refresh}/>}
 {packages.data?.map(p=><div key={p.id} className="space-y-2 rounded-md border p-3"><p className="font-medium text-sm">{ukDate(p.payload.from)} to {ukDate(p.payload.to)} · {p.payload.destination}</p><p className="text-xs text-muted-foreground">Issued {ukDate(p.issued_at.slice(0,10))} · mapping version {p.payload.mapping_revision} · {p.id}</p><DownloadPackage item={p}/><HandoffForm org={org} item={p} refresh={refresh}/></div>)}
 </div>
 </ControlSection>;
}
