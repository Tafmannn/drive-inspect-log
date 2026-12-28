import { isAxentraBrand } from "./emailBrand.ts";
import { STATEMENT_LOGO } from "./statementLogo.ts";

/**
 * The driver pay statement. One renderer for the in-app download and the
 * archived/emailed copy (driver-statement Edge Function). The look follows the
 * invoice (THEME, cards, table and total box in src/lib/invoicePdf.ts); change
 * the two together.
 */

/** Display details frozen at issue (driver_pay.statement_presentation). */
export interface StatementLineDetail {
 kind:string;category?:string|null;job_ref?:string|null;vehicle_reg?:string|null;
 from_town?:string|null;to_town?:string|null;leg?:number|null;legs?:number|null;
 /** Only on a retainer that began part-way through its week or month. */
 paid_from?:string|null;days?:number|null;period_days?:number|null;
}
export interface StatementPresentation {
 business?:{legal_name?:string|null;address?:string|null;company_number?:string|null;vat_number?:string|null;email?:string|null;phone?:string|null}|null;
 items?:StatementLineDetail[];
}
/** Rendering inputs are exclusively the whitelisted issued snapshots. */
export interface DriverStatementPdf {
 id:string;issued_at:string;
 /** Missing on a statement issued before display details existed. */
 presentation?:StatementPresentation|null;
 payload:{
  organisation:string;driver_name:string;kind:string;currency:string;currency_exponent:number;
  period:{starts_on:string;ends_before:string;cycle?:string}|null;
  net_minor:string;vat_minor:string;gross_minor:string;
  summary:{cash_minor:string;credit_minor:string;reduction_minor:string;due_minor:string};
  items:{description:string;service_date:string|null;net_minor:string;vat_minor:string;gross_minor:string}[];
  corrections:{date:string;gross_minor:string;applied_minor:string}[];
  payments:{date:string;amount_minor:string;reversed:boolean}[];
 };
}

type RGB=[number,number,number];
type Padding={top:number;bottom:number;left:number;right:number};
interface CellStyles {
 fontSize?:number;fontStyle?:"normal"|"bold";halign?:"left"|"right";valign?:"top"|"middle";
 textColor?:RGB;fillColor?:RGB;lineColor?:RGB;lineWidth?:number;cellPadding?:Padding;cellWidth?:number;minCellHeight?:number;
}
interface TableCell {content:string;colSpan?:number;styles?:CellStyles;detail?:string}
interface CellHook {section:string;cell:{raw:unknown;x:number;y:number;height:number;text:string[];styles:object}}
interface TableOptions {
 startY:number;margin:Padding;theme:"plain";rowPageBreak:"avoid";showHead:"everyPage";
 styles:CellStyles;headStyles:CellStyles;columnStyles:Record<string,CellStyles>;
 head:TableCell[][];body:TableCell[][];
 didDrawPage:()=>void;willDrawCell:(hook:CellHook)=>void;didDrawCell:(hook:CellHook)=>void;
}
/** The part of jsPDF used here (the browser and Deno import separate copies). */
interface PdfDocument {
 setFont:(family:string,style:string)=>unknown;setFontSize:(n:number)=>unknown;
 setTextColor:(r:number,g:number,b:number)=>unknown;setFillColor:(r:number,g:number,b:number)=>unknown;setDrawColor:(r:number,g:number,b:number)=>unknown;
 setLineWidth:(n:number)=>unknown;
 text:(v:string,x:number,y:number,options?:{align?:"right"})=>unknown;getTextWidth:(v:string)=>number;
 line:(x1:number,y1:number,x2:number,y2:number)=>unknown;rect:(x:number,y:number,w:number,h:number,style:string)=>unknown;
 roundedRect:(x:number,y:number,w:number,h:number,rx:number,ry:number,style:string)=>unknown;
 addImage:(data:string,format:string,x:number,y:number,w:number,h:number,alias?:string,compression?:"FAST")=>unknown;
 addPage:()=>unknown;setPage:(n:number)=>unknown;getNumberOfPages:()=>number;
 setProperties:(p:{title:string;author:string})=>unknown;
}

const C={navy:[23,47,82],muted:[87,107,133],line:[212,226,240],soft:[248,250,253],pale:[237,245,252],accent:[43,125,201],totalBg:[238,244,250],totalText:[24,59,96],white:[255,255,255],green:[21,128,61],greenBg:[240,253,244],greenLine:[187,247,208]} satisfies Record<string,RGB>;
const PAGE_W=210,PAGE_H=297,M=14,CW=PAGE_W-2*M,RIGHT=PAGE_W-M,BANNER_H=46,CONT_H=16,TOP=CONT_H+8,BOTTOM=PAGE_H-18;
/** Longer histories become a table that can run over pages. */
const CARD_ROWS=10;
const MONTHS=["January","February","March","April","May","June","July","August","September","October","November","December"];

export function statementMoney(currency:string,exponent:number,minor:string) {
 if(!/^-?\d+$/.test(minor)||!/^[A-Z]{3}$/.test(currency)||!Number.isInteger(exponent)||exponent<0||exponent>4)throw new Error("INVALID_STATEMENT_AMOUNT");
 const value=BigInt(minor),digits=(value<0n?-value:value).toString().padStart(exponent+1,"0");
 const whole=exponent?digits.slice(0,-exponent):digits;
 return (value<0n?"-":"")+(currency==="GBP"?"£":currency+" ")+BigInt(whole).toLocaleString("en-GB")+(exponent?"."+digits.slice(-exponent):"");
}
/** "14 December 2026"; the calendar date as stored, with no time zone shift. */
export function statementDate(iso:string|null|undefined,short=false):string {
 const m=/^(\d{4})-(\d{2})-(\d{2})/.exec(iso??""),month=m?MONTHS[Number(m[2])-1]:undefined;
 return m&&month?`${Number(m[3])} ${short?month.slice(0,3):month} ${m[1]}`:"-";
}
/** An issue timestamp as the UK calendar date. */
function issuedDate(iso:string):string {
 const d=new Date(iso);
 return Number.isNaN(d.getTime())?"-":d.toLocaleDateString("en-GB",{day:"numeric",month:"long",year:"numeric",timeZone:"Europe/London"});
}
/** Inclusive range from the stored half-open one: "14 - 20 December 2026". */
export function statementPeriod(period:{starts_on:string;ends_before:string}):string {
 const end=new Date(period.ends_before+"T00:00:00Z");
 end.setUTCDate(end.getUTCDate()-1);
 if(Number.isNaN(end.getTime()))return "-";
 const from=statementDate(period.starts_on),to=statementDate(end.toISOString());
 if(from===to)return from;
 const [fd,fm,fy]=from.split(" "),[,tm,ty]=to.split(" ");
 if(fy!==ty)return from+" - "+to;
 return fm===tm?`${fd} - ${to}`:`${fd} ${fm} - ${to}`;
}
/** The PDF's built-in font covers Latin-1 only: "Łukasz" prints as "Lukasz", never as noise. */
export function statementText(value:string|null|undefined):string {
 const extra:Record<string,string>={"ł":"l","Ł":"L","đ":"d","Đ":"D","ı":"i","œ":"oe","Œ":"OE","\u2013":"-","\u2014":"-","\u2018":"'","\u2019":"'","\u201c":'"',"\u201d":'"',"\u2026":"..."};
 return Array.from(value??"",ch=>{
  if(ch.charCodeAt(0)<256&&ch.length===1)return ch;
  return extra[ch]??(ch.normalize("NFKD").replace(/[^\u0020-\u00ff]/g,"")||(/\p{M}/u.test(ch)?"":"?"));
 }).join("").replace(/\s+/g," ").trim();
}
const words=(v:string)=>{const t=v.replace(/_/g," ").trim();return t.charAt(0).toUpperCase()+t.slice(1);};
const phoneText=(v:string)=>/^07\d{9}$/.test(v.replace(/\s/g,""))?v.replace(/\s/g,"").replace(/^(\d{5})/,"$1 "):v;

type Group="earning"|"expense"|"other";
/** What one line says. Falls back to the payload's own wording. */
export function statementLine(description:string,detail:StatementLineDetail|undefined):{group:Group;title:string;detail:string} {
 const job=[detail?.job_ref?"Job "+detail.job_ref:"",detail?.vehicle_reg??""].filter(Boolean).join(" | ");
 const towns=detail?.from_town&&detail.to_town?`${detail.from_town} to ${detail.to_town}`:detail?.from_town?"From "+detail.from_town:detail?.to_town?"To "+detail.to_town:"";
 const leg=detail?.leg&&detail.legs&&detail.legs>1?`Leg ${detail.leg} of ${detail.legs}`:"";
 const route=[towns,leg].filter(Boolean).join(", ");
 switch(detail?.kind) {
  case "segment":return {group:"earning",title:job||description,detail:route};
  case "abort":return {group:"earning",title:[["Aborted job",detail.job_ref??""].filter(Boolean).join(" "),detail.vehicle_reg??""].filter(Boolean).join(" | "),detail:route};
  case "day":return {group:"earning",title:"Day rate",detail:""};
  case "retainer":return {group:"earning",title:"Retainer",detail:detail.days&&detail.period_days?`${detail.days} of ${detail.period_days} days, from ${statementDate(detail.paid_from)}`:""};
  case "adjustment":return {group:"earning",title:"Adjustment",detail:job};
  case "expense":return {group:"expense",title:detail.category?words(detail.category):"Expense",detail:job};
  case "correction":return {group:"other",title:"Correction",detail:job};
  case "opening_balance":return {group:"other",title:"Opening balance",detail:""};
 }
 if(description==="Expense reimbursement")return {group:"expense",title:description,detail:""};
 return {group:description==="Driver earnings"?"earning":"other",title:description,detail:""};
}
const GROUPS:{key:Group;heading:string;label:string}[]=[
 {key:"earning",heading:"EARNINGS",label:"Earnings"},
 {key:"expense",heading:"EXPENSES PAID BACK TO YOU",label:"Expenses paid back"},
 {key:"other",heading:"OTHER ITEMS",label:"Other items"},
];
export function statementReference(id:string):string {return id.slice(0,8).toUpperCase();}

export function renderDriverStatement<T extends PdfDocument>(doc:T,table:(doc:T,options:TableOptions)=>void,statement:DriverStatementPdf):T {
 const p=statement.payload,money=(minor:string|bigint)=>statementMoney(p.currency,p.currency_exponent,String(minor));
 const org=statementText(p.organisation)||"Driver pay",ref=statementReference(statement.id),business=statement.presentation?.business??{};
 const gross=BigInt(p.gross_minor),cash=BigInt(p.summary.cash_minor),credit=BigInt(p.summary.credit_minor),reduction=BigInt(p.summary.reduction_minor),due=BigInt(p.summary.due_minor);
 const settled=due===0n,paid=cash+credit,balanceLabel=settled?"BALANCE":"STILL TO PAY";

 const font=(size:number,style:"normal"|"bold"|"italic",c:RGB)=>{doc.setFont("helvetica",style);doc.setFontSize(size);doc.setTextColor(...c);};
 const right=(v:string,x:number,y:number)=>doc.text(v,x,y,{align:"right"});
 const fit=(v:string,width:number)=>{
  if(doc.getTextWidth(v)<=width)return v;
  let t=v;
  while(t.length>1&&doc.getTextWidth(t+"...")>width)t=t.slice(0,-1);
  return t.trimEnd()+"...";
 };
 /** Names are never cut short on a pay document: they are set smaller first. */
 const shrink=(v:string,width:number,size:number,min:number)=>{
  let n=size;
  doc.setFontSize(n);
  while(n>min&&doc.getTextWidth(v)>width){n-=0.5;doc.setFontSize(n);}
  return fit(v,width);
 };
 /** One line at normal size, else two smaller lines split near the middle. */
 const twoLines=(v:string,x:number,y:number,width:number)=>{
  if(doc.getTextWidth(v)<=width){doc.text(v,x,y);return;}
  const before=v.lastIndexOf(" ",Math.ceil(v.length/2)),at=before>0?before:v.indexOf(" ");
  if(at<1){doc.text(shrink(v,width,8.5,4),x,y);return;}
  const first=v.slice(0,at),second=v.slice(at+1),longest=doc.getTextWidth(first)>doc.getTextWidth(second)?first:second;
  shrink(longest,width,6.5,4);
  doc.text(first,x,y-1.2);doc.text(second,x,y+1.4);
 };
 const panel=(x:number,y:number,w:number,h:number,fill:RGB=C.soft,line:RGB=C.line)=>{doc.setFillColor(...fill);doc.setDrawColor(...line);doc.setLineWidth(0.25);doc.roundedRect(x,y,w,h,2,2,"FD");};
 const rule=(x1:number,y:number,x2:number,c:RGB,width:number)=>{doc.setDrawColor(...c);doc.setLineWidth(width);doc.line(x1,y,x2,y);};
 const continuation=()=>{
  font(10,"bold",C.navy);doc.text("PAY STATEMENT "+ref,M,CONT_H/2+1.5);
  font(8,"bold",C.muted);right("CONTINUED",RIGHT,CONT_H/2+1.5);
  rule(0,CONT_H,PAGE_W,C.accent,0.35);
 };
 const room=(y:number,needed:number)=>{if(y+needed<=BOTTOM)return y;doc.addPage();continuation();return TOP;};

 // Banner
 const periodText=p.period?statementPeriod(p.period):words(p.kind);
 if(isAxentraBrand(org)) {
  const k=(BANNER_H-8)/STATEMENT_LOGO.height;
  doc.addImage(STATEMENT_LOGO.dataUrl,"PNG",M,4,STATEMENT_LOGO.width*k,STATEMENT_LOGO.height*k,"axentra-logo","FAST");
 } else {
  font(20,"bold",C.navy);doc.text(shrink(org,CW*0.5,20,9),M,BANNER_H/2+3);
 }
 font(22,"bold",C.navy);right("PAY STATEMENT",RIGHT,19);
 font(10,"bold",C.accent);right(ref,RIGHT,29);
 font(7.5,"normal",C.muted);right(periodText,RIGHT,35);
 rule(0,BANNER_H,PAGE_W,C.accent,0.35);

 // Details and balance cards
 let y=BANNER_H+8;
 const cardW=(CW-8)/2,cardX=M+cardW+8;
 const meta:[string,string][]=[["Driver:",statementText(p.driver_name)],["Statement No:",ref],["Issued:",issuedDate(statement.issued_at)],
  [p.period?"Pay Period:":"Type:",periodText]];
 if(p.period?.cycle)meta.push(["Pay Cycle:",words(p.period.cycle)]);
 const cardH=Math.max(15.5+meta.length*6.5,44);
 const card=(x:number,title:string)=>{
  panel(x,y,cardW,cardH);
  doc.setFillColor(...C.pale);doc.roundedRect(x+0.15,y+0.15,cardW-0.3,7.5,2,2,"F");doc.rect(x+0.15,y+5.5,cardW-0.3,2.15,"F");
  font(7.5,"bold",C.navy);doc.text(title,x+5,y+5.2);
 };
 card(M,"STATEMENT DETAILS");card(cardX,balanceLabel);
 meta.forEach(([label,value],i)=>{
  const ly=y+13.5+i*6.5;
  font(8,"bold",C.muted);doc.text(label,M+6,ly);
  font(8.5,i===0?"bold":"normal",C.navy);twoLines(value,M+34,ly,cardW-39);
 });
 const status=settled?"PAID IN FULL":paid>0n?"PART PAID":"AWAITING PAYMENT",nothingOwed=settled&&paid===0n;
 font(24,"bold",C.navy);doc.text(shrink(money(due),cardW-12,24,8),cardX+6,y+21.5);
 const pill=nothingOwed?"NOTHING TO PAY":status;
 font(7,"bold",settled?C.green:C.accent);
 const pillW=doc.getTextWidth(pill)+8;
 doc.setFillColor(...(settled?C.greenBg:C.pale));doc.setDrawColor(...(settled?C.greenLine:C.line));doc.setLineWidth(0.25);
 doc.roundedRect(cardX+6,y+26,pillW,6.4,3.2,3.2,"FD");doc.text(pill,cardX+10,y+30.3);
 font(8,"normal",C.muted);
 const payable=gross>0n?gross-reduction:0n;
 doc.text(settled&&paid>0n?money(paid)+" settled for this period":paid>0n?`${money(paid)} of ${money(payable)} settled so far`:"Total for this period "+money(gross),cardX+6,y+39);
 y+=cardH+10;

 // Items, grouped
 const presented=statement.presentation?.items;
 const details=presented?.length===p.items.length?presented:undefined;
 const lines=p.items.map((item,i)=>({item,...statementLine(item.description,details?.[i])}));
 const vat=p.items.some(i=>BigInt(i.vat_minor)!==0n);
 const sum=(group:Group)=>lines.filter(l=>l.group===group).reduce((total,l)=>total+BigInt(l.item.gross_minor),0n);
 const used=GROUPS.filter(g=>lines.some(l=>l.group===g.key));
 const dateW=29,netW=23,vatW=21,totalW=vat?25:28,textW=CW-dateW-totalW-(vat?netW+vatW:0)-9;
 const money4:Padding={top:2.3,bottom:2.3,left:2,right:4};
 const inline=(title:string,detail:string)=>{
  font(8.5,"normal",C.navy);const a=doc.getTextWidth(title);
  font(7.5,"normal",C.muted);return a+4+doc.getTextWidth(detail)<=textW;
 };
 const body:TableCell[][]=[];
 for(const group of used) {
  const styles:CellStyles={fillColor:C.pale,fontStyle:"bold",fontSize:7.5,cellPadding:{top:2.5,bottom:2.5,left:5,right:4}};
  body.push([{content:group.heading,colSpan:vat?4:2,styles},{content:money(sum(group.key)),styles:{...styles,halign:"right"}}]);
  for(const line of lines.filter(l=>l.group===group.key)) {
   const title=statementText(line.title);
   font(7.5,"normal",C.muted);
   const detail=fit(statementText(line.detail),textW),stacked=!!detail&&!inline(title,detail);
   body.push([{content:statementDate(line.item.service_date,true)},{content:stacked?title+"\n"+detail:title,detail,...(stacked?{styles:{valign:"top"}}:{})},
    ...(vat?[{content:money(line.item.net_minor)},{content:money(line.item.vat_minor)}]:[]),{content:money(line.item.gross_minor)}]);
  }
 }
 const cellDetail=(hook:CellHook)=>hook.section==="body"?(hook.cell.raw as TableCell|null)?.detail:undefined;
 const history=(startY:number,head:TableCell[],rows:TableCell[][],columnStyles:Record<string,CellStyles>)=>{
  const firstPage=doc.getNumberOfPages();
  let bottom=startY;
  table(doc,{
   startY,margin:{left:M,right:M,top:TOP,bottom:PAGE_H-BOTTOM},theme:"plain",rowPageBreak:"avoid",showHead:"everyPage",
   styles:{fontSize:8.5,cellPadding:{top:2.3,bottom:2.3,left:5,right:4},valign:"middle",lineColor:C.line,lineWidth:0.15,textColor:C.navy,minCellHeight:7.6},
   headStyles:{fillColor:C.white,textColor:C.muted,fontStyle:"bold",fontSize:7.5,cellPadding:{top:3,bottom:3,left:5,right:4}},
   columnStyles,head:[head],body:rows,
   didDrawPage:()=>{if(doc.getNumberOfPages()>firstPage)continuation();},
   // A stacked detail line keeps its reserved height but is drawn smaller.
   willDrawCell:hook=>{if(cellDetail(hook)&&(hook.cell.raw as TableCell).content.includes("\n"))hook.cell.text=hook.cell.text.slice(0,-1);},
   didDrawCell:hook=>{
    bottom=hook.cell.y+hook.cell.height;
    const detail=cellDetail(hook);
    if(!detail)return;
    const raw=hook.cell.raw as TableCell,stacked=raw.content.includes("\n");
    font(8.5,"normal",C.navy);
    const offset=stacked?0:doc.getTextWidth(raw.content)+4;
    font(7.5,"normal",C.muted);
    doc.text(detail,hook.cell.x+5+offset,stacked?hook.cell.y+hook.cell.height-2.9:hook.cell.y+hook.cell.height/2+0.95);
   },
  });
  return bottom;
 };
 const rightCell=(content:string):TableCell=>({content,styles:{halign:"right"}});
 const amount=(cellWidth:number,strong=false):CellStyles=>({cellWidth,halign:"right",cellPadding:money4,...(strong?{fontStyle:"bold"}:{})});
 y=history(y,[{content:"DATE"},{content:"JOB / DESCRIPTION"},...(vat?[rightCell("NET"),rightCell("VAT"),rightCell("TOTAL")]:[rightCell("AMOUNT")])],body,
  vat?{0:{cellWidth:dateW},2:amount(netW),3:amount(vatW),4:amount(totalW,true)}:{0:{cellWidth:dateW},2:amount(totalW,true)})+8;

 // Totals beside the payments received
 const totals:{label:string;value:string;strong?:boolean}[]=used.map(g=>({label:g.label,value:money(sum(g.key))}));
 if(vat)totals.push({label:"Includes VAT",value:money(p.vat_minor)});
 totals.push({label:"Total for this period",value:money(gross),strong:true});
 if(gross<0n)totals.push({label:"Carried forward to a later statement",value:money(-gross)});
 if(reduction!==0n)totals.push({label:"Less corrections",value:money(-reduction)});
 if(credit!==0n)totals.push({label:"Less advances and credits",value:money(-credit)});
 if(cash!==0n)totals.push({label:"Less payments made",value:money(-cash)});
 const longPayments=p.payments.length>CARD_ROWS,shown=longPayments?[]:p.payments;
 const payH=12+Math.max(shown.length,1)*6,totalsW=72,totalsX=RIGHT-totalsW,payW=CW-totalsW-10;
 y=room(y,Math.max(payH,totals.length*6.5+18));
 panel(M,y-2,payW,payH);
 doc.setFillColor(...C.accent);doc.rect(M,y-2,1.2,payH,"F");
 font(8,"bold",C.navy);doc.text("PAYMENTS MADE TO YOU",M+7,y+4);
 if(!shown.length){font(8.5,"normal",C.muted);doc.text(longPayments?`${p.payments.length} payments, listed below.`:"No payments recorded yet.",M+7,y+10.5);}
 shown.forEach((payment,i)=>{
  const ly=y+10.5+i*6,tone=payment.reversed?C.muted:C.navy;
  font(8.5,"normal",tone);doc.text(statementDate(payment.date),M+7,ly);
  if(payment.reversed){font(7.5,"italic",C.muted);doc.text("Reversed, not counted",M+40,ly);}
  font(8.5,payment.reversed?"normal":"bold",tone);right(money(payment.amount_minor),M+payW-5,ly);
 });
 let ty=y;
 for(const row of totals) {
  if(row.strong)rule(totalsX,ty-2.2,RIGHT,C.line,0.2);
  font(8.5,row.strong?"bold":"normal",row.strong?C.navy:C.muted);doc.text(row.label,totalsX,ty+2);
  font(8.5,row.strong?"bold":"normal",C.navy);right(row.value,RIGHT,ty+2);
  ty+=6.5;
 }
 ty+=5.5;
 panel(totalsX,ty-5,totalsW,11,C.totalBg);
 font(10.5,"bold",C.totalText);doc.text(balanceLabel,totalsX+5,ty+2);right(money(due),RIGHT-4,ty+2);
 y=Math.max(ty+14,y+payH+6);

 const historyTable=(title:string,rows:[string,string,string][])=>{
  y=room(y,28);font(8,"bold",C.navy);doc.text(title,M,y+2);
  y=history(y+5,[{content:"DATE"},{content:"DETAILS"},rightCell("AMOUNT")],rows.map(r=>r.map(content=>({content}))),{0:{cellWidth:36},2:amount(30,true)})+8;
 };
 if(longPayments)historyTable("PAYMENTS MADE TO YOU",p.payments.map(x=>[statementDate(x.date),x.reversed?"Reversed, not counted":"Payment",money(x.amount_minor)]));

 // Corrections made after approval
 if(p.corrections.length) {
  const rows=p.corrections.map((c):[string,string,string]=>{
   const change=BigInt(c.gross_minor),applied=BigInt(c.applied_minor),held=-change-applied;
   let note="Taken off this balance";
   if(change>0n)note="Extra owed to you, on a separate statement";
   else if(change===0n)note="Checked, no change to the amount";
   else if(applied===0n)note="Held as a credit against other pay";
   else if(held>0n)note=`${money(applied)} taken off this balance, ${money(held)} held as a credit`;
   return [statementDate(c.date),note,(change>0n?"+":"")+money(change)];
  });
  if(rows.length>CARD_ROWS)historyTable("CORRECTIONS TO THIS STATEMENT",rows);
  else {
   const h=11+rows.length*5.5;
   y=room(y,h);
   panel(M,y-2,CW,h);
   font(8,"bold",C.navy);doc.text("CORRECTIONS TO THIS STATEMENT",M+6,y+4);
   rows.forEach(([date,note,value],i)=>{
    const ly=y+10+i*5.5;
    font(8.5,"normal",C.navy);doc.text(date,M+6,ly);
    font(8,"normal",C.muted);doc.text(note,M+41,ly);
    font(8.5,"bold",C.navy);right(value,RIGHT-5,ly);
   });
   y+=h+6;
  }
 }

 const contact=[business.phone?"on "+phoneText(statementText(business.phone)):"",business.email?(business.phone?"or ":"at ")+statementText(business.email):""].filter(Boolean).join(" ");
 y=room(y,6);
 font(8,"normal",C.muted);doc.text(fit(`Something not right? Contact ${org}${contact?" "+contact:""} and quote ${ref}.`,CW),M,y+2);

 // Footer on every page
 const footer=[statementText(business.legal_name)||org,statementText(business.address),business.company_number?"Company no. "+statementText(business.company_number):"",business.vat_number?"VAT no. "+statementText(business.vat_number):""].filter(Boolean).join("  |  ");
 const pages=doc.getNumberOfPages();
 for(let i=1;i<=pages;i++) {
  doc.setPage(i);
  rule(M,PAGE_H-10,RIGHT,C.line,0.2);
  font(6.5,"normal",C.muted);
  const label=`Pay statement ${ref}  |  Page ${i} of ${pages}`;
  right(label,RIGHT,PAGE_H-6);doc.text(fit(footer,CW-doc.getTextWidth(label)-6),M,PAGE_H-6);
 }
 doc.setProperties({title:"Pay statement "+ref,author:org});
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
