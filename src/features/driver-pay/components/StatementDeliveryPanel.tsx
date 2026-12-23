import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Input } from "@/components/ui/input";
import { useAction } from "../usePayAction";
import { driverStatementAction,payRpc,type LockedSettlement,type StatementDeliveryStatus } from "../workspaceApi";
import { ActionButton,ActionFeedback,Confirm,Empty,Field,LoadState,Notice,ReasonFields,Status } from "./PayShared";

type Props={org:string;settlement:LockedSettlement;refresh:()=>void};
function saveArchivedPdf(id:string,base64:string) {
 const bytes=Uint8Array.from(atob(base64),c=>c.charCodeAt(0));
 if(new TextDecoder().decode(bytes.slice(0,5))!=="%PDF-")throw new Error("Invalid archived PDF");
 const url=URL.createObjectURL(new Blob([bytes],{type:"application/pdf"})),link=document.createElement("a");
 link.href=url;link.download="AXENTRA_PAY_"+id.slice(0,8).toUpperCase()+".pdf";link.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
}
function RecipientControl({org,status,refresh}:{org:string;status:StatementDeliveryStatus;refresh:()=>void}) {
 const [email,setEmail]=useState(""),[reason,setReason]=useState(""),[reference,setReference]=useState(""),[confirmed,setConfirmed]=useState(false);
 const action=useAction(refresh);
 const base={p_org_id:org,p_driver_profile_id:status.driver_profile_id,p_reason:reason,p_reference:reference};
 const save=(verify:boolean)=>void action.run(JSON.stringify([base,verify,email]),id=>payRpc("driver_pay_verify_statement_recipient",{...base,p_request_id:id,p_email:verify?email:null,p_verified:verify}),verify?"Recipient verification recorded.":"Recipient verification revoked.");
 return <details className="rounded-md border p-3 space-y-2"><summary className="cursor-pointer text-sm font-medium">Verify or revoke statement recipient</summary>
 <p className="text-sm">Driver account mailbox: {status.account_email??"No matching mailbox"}</p>
 <Field label="Independently verified mailbox"><Input type="email" value={email} onChange={e=>{setEmail(e.target.value);setConfirmed(false);}}/></Field>
 <ReasonFields reason={reason} setReason={setReason} reference={reference} setReference={setReference}/>
 <Confirm checked={confirmed} change={setConfirmed}>I independently confirmed the driver's mailbox and permission to send a financial statement.</Confirm>
 <div className="flex flex-wrap gap-2"><ActionButton busy={action.busy} disabled={!confirmed||!email.trim()||email.trim().toLowerCase()!==status.account_email||!reason.trim()||!reference.trim()} onClick={()=>save(true)}>Verify mailbox</ActionButton>
 {status.verified_recipient&&<ActionButton busy={action.busy} disabled={!reason.trim()||!reference.trim()} onClick={()=>save(false)}>Revoke verified mailbox</ActionButton>}</div><ActionFeedback action={action}/>
 </details>;
}
function ManualSend({org,status,settlement,refresh}:{org:string;status:StatementDeliveryStatus;settlement:LockedSettlement;refresh:()=>void}) {
 const [selected,setSelected]=useState(""),[reason,setReason]=useState(""),[confirmed,setConfirmed]=useState(false);
 const action=useAction(refresh);
 const recipient=status.verified_recipient,current=status.files.find(f=>f.statement_id===selected&&f.current&&f.archived&&!f.status);
 const enabled=!!recipient&&!!current&&!settlement.has_hold;
 const send=async(id:string)=>{
  if(!recipient||!current)return;
  try {
  const result=await driverStatementAction({action:"send",org_id:org,statement_id:current.statement_id,recipient_id:recipient.id,confirmed:true,reason,request_id:id});
  if(result.status!=="accepted")throw new Error("Statement provider outcome: "+(result.status??"review required")+". Do not resend until reviewed.");
  } finally { refresh(); }
 };
 return <div className="space-y-2 border rounded-md p-3">
 <Field label="Current archived statement"><select className="h-11 w-full rounded-md border bg-background px-3" value={selected} onChange={e=>{setSelected(e.target.value);setConfirmed(false);}}><option value="">Select statement</option>{status.files.filter(f=>f.current&&f.archived&&!f.status).map(f=><option key={f.statement_id} value={f.statement_id}>{f.statement_id.slice(0,8)}</option>)}</select></Field>
 <p className="text-sm">Verified recipient: {recipient?.email??"Not verified"}</p>
 <ReasonFields reason={reason} setReason={setReason}/>
 <Confirm checked={confirmed} change={setConfirmed}>Send the current archived statement to this verified mailbox only.</Confirm>
 <ActionButton busy={action.busy} disabled={!enabled||!confirmed||!reason.trim()} onClick={()=>void action.run(JSON.stringify([selected,recipient?.id,reason]),send,"Email provider accepted the request. Delivery is not yet confirmed.")}>Send private statement</ActionButton><ActionFeedback action={action}/>
 <p className="text-xs text-muted-foreground">Sending requires the separately configured delivery service. Ambiguous outcomes must be reconciled manually; no automatic retry.</p>
 </div>;
}
export function StatementDeliveryPanel({org,settlement,refresh}:Props) {
 const query=useQuery({queryKey:["driver-pay",org,"statement-delivery",settlement.id],queryFn:()=>payRpc("driver_pay_statement_delivery_status",{p_org_id:org,p_settlement_id:settlement.id})});
 const action=useAction(refresh),status=query.data;
 return <div className="space-y-2 border rounded-md p-3"><h4 className="font-medium text-sm">Private PDF archive and manual delivery</h4>
 <LoadState loading={query.isLoading} error={query.error}/>
 {status&&<><RecipientControl org={org} status={status} refresh={refresh}/>
 {status.files.length?status.files.map(f=><div key={f.statement_id} className="flex flex-wrap gap-2 items-center justify-between border p-2 rounded-md text-sm">
 <span>Statement {f.statement_id.slice(0,8)} · {f.current?"Current":"Historical"} · {f.archived?"Archived":"Not archived"}</span>
 {f.status&&<Status value={f.status}/>}
 <ActionButton busy={action.busy} onClick={()=>void action.run(f.statement_id,async()=>{const result=await driverStatementAction({action:"archive",org_id:org,statement_id:f.statement_id});if(!result.pdf_base64)throw new Error("PDF archive unavailable");saveArchivedPdf(f.statement_id,result.pdf_base64);},"Private archived PDF downloaded.")}>{f.archived?"Download archived PDF":"Archive and download PDF"}</ActionButton>
 </div>):<Empty>Issue a statement before archiving.</Empty>}
 <ActionFeedback action={action}/>
 {settlement.has_hold&&<Notice error>Resolve source holds before sending a statement.</Notice>}
 <ManualSend org={org} status={status} settlement={settlement} refresh={refresh}/></>}
 </div>;
}
