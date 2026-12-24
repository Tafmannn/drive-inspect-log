import { serve } from "https://deno.land/std@0.168.0/http/server.ts";
import { createClient, type SupabaseClient } from "https://esm.sh/@supabase/supabase-js@2";
import { jsPDF } from "npm:jspdf@4.2.1";
import { autoTable } from "npm:jspdf-autotable@5.0.8";
import { authenticateCaller,corsHeaders,inactiveAccountError,jsonRes } from "../_shared/auth.ts";
import { emailDeliveryGate } from "../_shared/deliveryGuard.ts";
import { resolveSender } from "../_shared/emailSender.ts";
import { renderDriverStatement,statementProviderOutcome,statementReference,statementSendEnabled,type DriverStatementPdf } from "../_shared/driverStatementPdf.ts";

const uuid=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
async function rpc(client:SupabaseClient,name:string,args:Record<string,unknown>) {
 const {data,error}=await client.rpc(name,args);
 if(error)throw new Error(error.code==="42501"?"FORBIDDEN":"STATEMENT_REVIEW_REQUIRED");
 return data;
}
async function archive(user:SupabaseClient,admin:SupabaseClient,actor:string,org:string,id:string) {
 const scope={p_org_id:org,p_statement_id:id},source=await rpc(user,"driver_pay_statement_source",scope) as DriverStatementPdf&{payload_hash:string};
 const doc=renderDriverStatement(new jsPDF({unit:"mm",format:"a4",compress:true}),autoTable,source);
 const dataUri=doc.output("datauristring");
 const encoded=dataUri.slice(dataUri.indexOf(",")+1);
 return await rpc(admin,"driver_pay_archive_statement_pdf",{...scope,p_actor:actor,p_payload_hash:source.payload_hash,p_pdf_base64:encoded});
}
async function sendManual(user:SupabaseClient,admin:SupabaseClient,actor:string,body:Record<string,unknown>,sender:string,key:string) {
 const scope={p_org_id:body.org_id as string,p_statement_id:body.statement_id as string};
 // Never accept an arbitrary mailbox or client-supplied attachment.
 const q=await rpc(user,"driver_pay_request_statement_delivery",{...scope,p_recipient_id:body.recipient_id,p_reason:body.reason,p_request_id:body.request_id});
 const deliveryScope={p_org_id:scope.p_org_id,p_delivery_id:q.id};
 const claim=await rpc(admin,"driver_pay_claim_statement_delivery",{...deliveryScope,p_actor:actor});
 if(claim.status!=="claimed")return {status:claim.status};
 const finish=async(status:string,providerId:string|null,error:string|null)=>{
  const ok=await rpc(admin,"driver_pay_finish_statement_delivery",{...deliveryScope,p_status:status,p_provider_id:providerId,p_error_code:error});
  if(ok!==true)throw new Error("STATEMENT_OUTCOME_REVIEW_REQUIRED");
 };
 if(!emailDeliveryGate(claim.email).send){await finish("failed",null,"EMAIL_SUPPRESSED");return {status:"failed"};}
 try {
  const result=await fetch("https://api.resend.com/emails",{
   method:"POST",headers:{Authorization:"Bearer "+key,"Content-Type":"application/json","Idempotency-Key":"driver-statement-"+q.id},
   body:JSON.stringify({from:sender,to:[claim.email],subject:"Your Axentra pay statement",text:"Please find your pay statement attached. Contact Axentra directly with any questions.",attachments:[{filename:"AXENTRA_PAY_"+statementReference(claim.statement_id)+".pdf",content:claim.pdf_base64}]}),
   signal:AbortSignal.timeout(25000)
  });
  const response=await result.json().catch(()=>({}));
  const outcome=statementProviderOutcome(result.status,response?.id);
  await finish(outcome.status,outcome.providerId,outcome.error);
  return {status:outcome.status};
 }catch{
  await finish("review_required",null,"DISPATCH_INTERRUPTED").catch(()=>undefined);
  return {status:"review_required"};
 }
}
serve(async req=>{
 if(req.method==="OPTIONS")return new Response(null,{headers:corsHeaders});
 if(req.method!=="POST")return jsonRes({error:"METHOD_NOT_ALLOWED"},405);
 try {
  const auth=await authenticateCaller(req);
  if("error" in auth)return auth.error;
  const {caller,admin}=auth;
  if(!caller.isAdmin||inactiveAccountError(caller.accountStatus))return jsonRes({error:"FORBIDDEN"},403);
  const body=await req.json();
  if(!uuid.test(body?.org_id??"")||!uuid.test(body?.statement_id??"")||(!caller.isSuperAdmin&&caller.orgId!==body.org_id))return jsonRes({error:"INVALID_SCOPE"},400);
  const user=createClient(Deno.env.get("SUPABASE_URL")!,Deno.env.get("SUPABASE_ANON_KEY")!,{global:{headers:{Authorization:req.headers.get("Authorization")!}}});
  if(body.action==="archive") {
   const stored=await archive(user,admin,caller.id,body.org_id,body.statement_id);
   return new Response(JSON.stringify(stored),{headers:{...corsHeaders,"Content-Type":"application/json","Cache-Control":"no-store"}});
  }
  if(body.action==="send") {
   const sender=resolveSender([Deno.env.get("DRIVER_STATEMENT_EMAIL_FROM")]),key=Deno.env.get("RESEND_API_KEY");
   // Explicit separate feature flag. An unknown project is never allowed;
   // the recipient-specific staging allowlist is checked again after claim.
   if(!statementSendEnabled(Deno.env.get("DRIVER_STATEMENT_EMAIL_ENABLED"),sender,key)||emailDeliveryGate("fixture@axentra-staging.test").environment==="unknown")return jsonRes({error:"STATEMENT_DELIVERY_DISABLED"},409);
   if(body.confirmed!==true||!uuid.test(body.recipient_id??"")||!uuid.test(body.request_id??"")||typeof body.reason!=="string"||!body.reason.trim())return jsonRes({error:"INVALID_MANUAL_SEND"},400);
   return jsonRes(await sendManual(user,admin,caller.id,body,sender!,key!));
  }
  return jsonRes({error:"INVALID_ACTION"},400);
 }catch(e){return jsonRes({error:e instanceof Error&&e.message==="FORBIDDEN"?"FORBIDDEN":"STATEMENT_REVIEW_REQUIRED"},e instanceof Error&&e.message==="FORBIDDEN"?403:409);}
});
