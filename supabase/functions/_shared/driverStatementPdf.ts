/** Shared rendering inputs are exclusively the whitelisted issued snapshot. */
export interface DriverStatementPdf {
 id:string;issued_at:string;
 payload:{
  organisation:string;driver_name:string;kind:string;currency:string;currency_exponent:number;
  period:{starts_on:string;ends_before:string}|null;
  net_minor:string;vat_minor:string;gross_minor:string;
  summary:{cash_minor:string;credit_minor:string;reduction_minor:string;due_minor:string};
  items:{description:string;service_date:string|null;net_minor:string;vat_minor:string;gross_minor:string}[];
  corrections:{date:string;gross_minor:string;applied_minor:string}[];
  payments:{date:string;amount_minor:string;reversed:boolean}[];
 };
}
type TableOptions={startY?:number;head:string[][];body:string[][];styles:{fontSize:number};headStyles?:{fillColor:[number,number,number]}};
type PdfDocument={setFontSize:(n:number)=>unknown;text:(v:string|string[],x:number,y:number)=>unknown;splitTextToSize:(s:string,n:number)=>string[]};
export function statementMoney(currency:string,exponent:number,minor:string) {
 if(!/^-?\d+$/.test(minor)||!/^[A-Z]{3}$/.test(currency)||!Number.isInteger(exponent)||exponent<0||exponent>4)throw new Error("INVALID_STATEMENT_AMOUNT");
 const value=BigInt(minor),digits=(value<0n?-value:value).toString().padStart(exponent+1,"0");
 const whole=exponent?digits.slice(0,-exponent):digits;
 return (value<0n?"-":"")+(currency==="GBP"?"£":currency+" ")+BigInt(whole).toLocaleString("en-GB")+(exponent?"."+digits.slice(-exponent):"");
}
export function renderDriverStatement<T extends PdfDocument>(doc:T,table:(doc:T,options:TableOptions)=>void,statement:DriverStatementPdf):T {
 const p=statement.payload,money=(minor:string)=>statementMoney(p.currency,p.currency_exponent,minor);
 doc.setFontSize(17);doc.text(p.organisation||"Driver settlement",14,18);
 doc.setFontSize(13);doc.text("Driver settlement statement",14,28);
 doc.setFontSize(10);
 const period=p.period?p.period.starts_on+" to "+p.period.ends_before+" (end excluded)":p.kind.replace(/_/g," ");
 const identity=doc.splitTextToSize(["Driver: "+p.driver_name,"Statement: "+statement.id,"Issued: "+statement.issued_at.slice(0,10),"Period: "+period].join("\n"),180);
 doc.text(identity,14,37);
 table(doc,{startY:39+identity.length*4.7,head:[["Service date","Description","Net","VAT","Gross"]],body:p.items.map(i=>[i.service_date??"—",i.description,money(i.net_minor),money(i.vat_minor),money(i.gross_minor)]),styles:{fontSize:9},headStyles:{fillColor:[35,47,65]}});
 table(doc,{head:[["Settlement summary","Amount"]],body:[
  ["Original net",money(p.net_minor)],["Original VAT",money(p.vat_minor)],["Original gross",money(p.gross_minor)],
  ["Payment allocations",money(p.summary.cash_minor)],["Advance / credit offsets",money(p.summary.credit_minor)],
  ["Corrections applied to this balance",money(p.summary.reduction_minor)],["Outstanding",money(p.summary.due_minor)]
 ],styles:{fontSize:9},headStyles:{fillColor:[35,47,65]}});
 if(p.corrections.length)table(doc,{head:[["Correction date","Balancing amount","Applied to original balance"]],body:p.corrections.map(c=>[c.date,money(c.gross_minor),money(c.applied_minor)]),styles:{fontSize:9}});
 if(p.payments.length)table(doc,{head:[["Payment date","Amount allocated","Status"]],body:p.payments.map(c=>[c.date,money(c.amount_minor),c.reversed?"Reversed":"Recorded externally"]),styles:{fontSize:9}});
 return doc;
}

/** Avoid accidental disclosure through sender configuration or environment. */
export function statementSendEnabled(flag:string|undefined,sender:string|null,key:string|undefined) {
 return flag==="true"&&!!sender&&!!key?.trim();
}
export function statementProviderOutcome(status:number,id:unknown) {
 if(status>=200&&status<300&&typeof id==="string"&&id.length>0&&id.length<=200)return {status:"accepted",providerId:id,error:null};
 // Any attempted request without an unambiguous acceptance is held. No
 // automatic retries, no fresh send on a timeout or provider rejection.
 return {status:"review_required",providerId:null,error:"PROVIDER_"+status};
}
