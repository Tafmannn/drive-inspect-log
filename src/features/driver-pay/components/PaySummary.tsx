import type { ReactNode } from "react";
import { ClipboardList, Wallet, ReceiptText, PoundSterling, Inbox, TrendingUp, Landmark,
  FilePenLine, ChartColumnBig, ClipboardCheck } from "lucide-react";


const glyphs = { overview: ClipboardList, earnings: PoundSterling, expenses: ReceiptText,
  settlements: Wallet, payments: Landmark, agreements: FilePenLine, reports: ChartColumnBig,
  inbox: Inbox, final: ClipboardCheck, profit: TrendingUp };
export function PaySummary({kind,label,value,children}:{
  kind:keyof typeof glyphs; label:string; value:ReactNode; children?:ReactNode;
}) {
  const Icon=glyphs[kind];
  return <div className="pay-summary">
    <span><Icon aria-hidden="true"/></span>
    <p>{label}</p><strong>{value}</strong>{children && <div>{children}</div>}
  </div>;
}
