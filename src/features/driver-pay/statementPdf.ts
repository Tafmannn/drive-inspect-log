import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { moneyAmount } from "./financeFormat";
import type { Statement } from "./workspaceApi";

export function buildStatementPdf(statement: Statement): jsPDF {
  const doc=new jsPDF();
  const p=statement.payload;
  const money=(minor:string)=>moneyAmount(p,minor).replace("−","-");
  doc.setFontSize(17);
  doc.text(p.organisation||"Driver settlement",14,18);
  doc.setFontSize(13);
  doc.text("Driver settlement statement",14,28);
  doc.setFontSize(10);
  const period=p.period ? p.period.starts_on+" to "+p.period.ends_before+" (end excluded)" : p.kind.replace(/_/g," ");
  const identity=doc.splitTextToSize(["Driver: "+p.driver_name,"Statement: "+statement.id,"Issued: "+statement.issued_at.slice(0,10),"Period: "+period].join("\n"),180) as string[];
  doc.text(identity,14,37);
  autoTable(doc,{startY:39+identity.length*4.7,head:[["Service date","Description","Net","VAT","Gross"]],body:p.items.map(i=>[i.service_date??"—",i.description,money(i.net_minor),money(i.vat_minor),money(i.gross_minor)]),styles:{fontSize:9},headStyles:{fillColor:[35,47,65]}});
  autoTable(doc,{head:[["Settlement summary","Amount"]],body:[
    ["Original net",money(p.net_minor)],["Original VAT",money(p.vat_minor)],["Original gross",money(p.gross_minor)],
    ["Payment allocations",money(p.summary.cash_minor)],["Advance / credit offsets",money(p.summary.credit_minor)],
    ["Corrections applied to this balance",money(p.summary.reduction_minor)],["Outstanding",money(p.summary.due_minor)]
  ],styles:{fontSize:9},headStyles:{fillColor:[35,47,65]}});
  if(p.corrections.length)autoTable(doc,{head:[["Correction date","Balancing amount","Applied to original balance"]],body:p.corrections.map(c=>[c.date,money(c.gross_minor),money(c.applied_minor)]),styles:{fontSize:9}});
  if(p.payments.length)autoTable(doc,{head:[["Payment date","Amount allocated","Status"]],body:p.payments.map(c=>[c.date,money(c.amount_minor),c.reversed?"Reversed":"Recorded externally"]),styles:{fontSize:9}});
  return doc;
}
export function downloadStatement(statement:Statement) {
  buildStatementPdf(statement).save("driver-settlement-"+statement.id+".pdf");
}
