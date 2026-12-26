import {parseMoneyInput} from "./financeFormat";
import type {Driver} from "./workspaceApi";

export type Debit={date:string;minor:string;description:string;reference:string};
export function major(minor:string) {
 const digits=minor.padStart(3,"0");
 return digits.slice(0,-2)+"."+digits.slice(-2);
}
function row(line:string) {
 const cells:string[]=[];
 let field="",quoted=false;
 for(let i=0;i<line.length;i++){
  const char=line[i];
  if(char==='"'){
   if(quoted && line[i+1]==='"'){field+='"';i++;}
   else quoted=!quoted;
  } else if(!quoted && char===','){cells.push(field.trim());field="";}
  else field+=char;
 }
 if(quoted)throw new Error("Unclosed quotation mark. Use one transaction per line.");
 return [...cells,field.trim()];
}
function dateValue(value:string) {
 const iso=value.replace(/^(\d{2})\/(\d{2})\/(\d{4})$/,"$3-$2-$1");
 if(!/^\d{4}-\d{2}-\d{2}$/.test(iso)||!Number.isFinite(Date.parse(iso)))return "";
 return new Date(iso).toISOString().slice(0,10)===iso?iso:"";
}
function columns(header:string[]) {
 const names=header.map(x=>x.toLowerCase());
 if(new Set(names).size!==names.length)throw new Error("Column headings must be unique.");
 const pick=(...fields:string[])=>names.findIndex(n=>fields.includes(n));
 const date=pick("date","transaction date","booking date"),debit=pick("debit","money out","debit amount","paid out");
 if(debit>=0 && pick("amount","amount (gbp)")>=0)throw new Error("Keep either Amount or Money Out, not both.");
 const value=debit<0?pick("amount","amount (gbp)"):debit;
 if(date<0||value<0)throw new Error("Use Date and either Amount (negative spending) or Money Out (positive spending).");
 return {date,value,signed:debit<0,currency:pick("currency","currency code"),id:pick("transaction id","transaction number","transaction reference"),
 text:names.flatMap((n,i)=>["description","details","name","payee","reference","transaction description","counter party"].includes(n)?[i]:[])};
}
function readDebit(cells:string[],c:ReturnType<typeof columns>):Debit|null {
 const raw=cells[c.value].replace("£","").trim();
 if(!raw)return null;
 if(!/^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d{1,2})?$/.test(raw))throw new Error("Invalid amount");
 const minor=parseMoneyInput(raw.split(",").join(""),2,true);
 if(!minor)throw new Error("Invalid amount");
 if(minor==="0"||c.signed&&!minor.startsWith("-"))return null;
 const date=dateValue(cells[c.date]);
 if(!date||!c.signed&&minor.startsWith("-"))throw new Error("Check date or debit sign");
 if(c.currency>=0 && cells[c.currency].toUpperCase()!=="GBP")throw new Error("Only GBP is supported");
 return {date,minor:minor.replace("-",""),description:c.text.map(i=>cells[i]).join(" "),reference:cells[c.id]??""};
}
export function parseStatement(text:string) {
 const [first,...lines]=text.replace(/^\uFEFF/,"").split(/\r?\n/);
 const header=row(first),c=columns(header);
 const debits:Debit[]=[];
 if(lines.length>5001)throw new Error("Export up to 5,000 transactions at a time.");
 lines.forEach((line,i)=>{
  if(!line.trim())return;
  try {
   const cells=row(line);
   if(cells.length!==header.length)throw new Error("Check column count");
   const debit=readDebit(cells,c);
   if(debit)debits.push(debit);
  } catch(error){throw Object.assign(new Error("Row "+(i+2)+" · "+String(error)),{cause:error});}
 });
 return debits;
}
function words(text:string){return " "+text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu," ").trim()+" ";}
export function suggestDriver(description:string,drivers:Driver[]) {
 const memo=words(description);
 const matches=drivers.filter(d=>d.name.trim().length>=4&&memo.includes(words(d.name)));
 return matches.length===1?matches[0]:undefined;
}
