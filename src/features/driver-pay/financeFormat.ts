import { ukDate } from "@/lib/formatDisplay";
import type { Json } from "@/integrations/supabase/types";
import { formatMinor, readableState, type LockedSettlement, type Money } from "./workspaceApi";

/** Show a verified pay fact as text. Facts are scalars; anything else is shown as JSON, never "[object Object]". */
export function factText(value: Json | undefined, missing = ""): string {
  if (value === null || value === undefined) return missing;
  return typeof value === "object" ? JSON.stringify(value) : String(value);
}

/** Convert entered major units to exact integer minor units. No Number arithmetic. */
export function parseMoneyInput(value: string, exponent: number, signed = false): string | null {
  if (!Number.isInteger(exponent) || exponent < 0 || exponent > 4) return null;
  const match = /^(-?)(0|[1-9][0-9]{0,14})(?:\.([0-9]{1,4}))?$/.exec(value.trim());
  if (!match || (!signed && match[1]) || (match[3]?.length ?? 0) > exponent) return null;
  const fraction = (match[3] ?? "").padEnd(exponent,"0");
  const amount = BigInt(match[2]+fraction) * (match[1] ? -1n : 1n);
  const digits = amount.toString();
  if (digits.replace("-","").length > 15 || (!signed && amount <= 0n)) return null;
  return digits;
}
export function moneyAmount(currency: Pick<Money,"currency"|"currency_exponent">, minor: string) {
  return formatMinor({currency:currency.currency,currency_exponent:currency.currency_exponent,gross_minor:minor});
}
/** CSV values are quoted; neutralise user-controlled spreadsheet formula strings. */
export function financeCsv(rows: readonly (readonly (string | number | null)[])[]): string {
  return rows.map(row=>row.map(value=>{
    const raw=String(value??"");
    // Exact signed integer fields are harmless numeric data. All other
    // formula-leading text (including leading whitespace) is escaped.
    const formula=/^[=+\-@]/.test(raw.trimStart()) || /^[\t\r\n]/.test(raw);
    const safe=formula && !/^-?\d+$/.test(raw) ? "'"+raw:raw;
    return '"'+safe.replace(/"/g,'""')+'"';
  }).join(",")).join("\r\n");
}
export function downloadFinanceCsv(filename:string, rows:readonly (readonly (string|number|null)[])[]) {
  const url=URL.createObjectURL(new Blob(["\uFEFF",financeCsv(rows)],{type:"text/csv;charset=utf-8"}));
  const link=document.createElement("a");
  link.href=url;link.download=filename;link.click();
  setTimeout(()=>URL.revokeObjectURL(url),1000);
}

export function settlementLabel(s:LockedSettlement) { return s.period ? ukDate(s.period.starts_on)+" – "+ukDate(s.period.ends_before)+" (exclusive)" : readableState(s.kind)+" · "+ukDate(s.approved_at); }

// Keep each denomination separate. An unavailable amount must never become zero.
export function moneyTotals(rows:Money[]) {
  const totals=new Map<string,Money>();
  for(const row of rows) {
    if(!/^-?\d+$/.test(row.gross_minor)) return "Unavailable";
    const key=row.currency+":"+row.currency_exponent;
    const gross_minor=String(BigInt(totals.get(key)?.gross_minor??"0")+BigInt(row.gross_minor));
    totals.set(key,{...row,gross_minor});
  }
  return Array.from(totals.values(),formatMinor).join(" · ") || "None";
}
