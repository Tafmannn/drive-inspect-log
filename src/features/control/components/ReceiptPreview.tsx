import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { resolveMediaUrlAsync } from "@/lib/mediaResolver";
import type { FinanceRow } from "../hooks/useControlFinanceData";
import { formatGbp } from "../lib/financeBreakdown";

type Receipt = FinanceRow["receipts"][number];

async function previewUrl(receipt: Receipt) {
  if (receipt.backend === "supabase" && receipt.backend_ref?.startsWith(receipt.expense_id + "/")) {
    const { data, error } = await supabase.storage.from("expense-receipts").createSignedUrl(receipt.backend_ref, 300);
    if (error || !data?.signedUrl) throw new Error("Receipt unavailable");
    return data.signedUrl;
  }
  return resolveMediaUrlAsync(receipt.url);
}

function ReceiptImage({ receipt }: Readonly<{ receipt: Receipt }>) {
  const [attempt, setAttempt] = useState(0);
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [zoom, setZoom] = useState(false);
  useEffect(() => {
    let current = true;
    previewUrl(receipt).then(src => {
      if (!current) return;
      if (src) setUrl(src);
      else setFailed(true);
    }).catch(() => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [receipt, attempt]);
  if (failed) return <div role="alert" className="space-y-2">
    <p>Receipt preview unavailable. Your expense is unchanged.</p>
    <Button className="min-h-11" variant="outline" type="button" onClick={() => {
      setUrl(null); setLoaded(false); setFailed(false); setAttempt(n => n + 1);
    }}>Try again</Button>
  </div>;
  return <div className="min-w-0">
    {!loaded && <output className="block rounded-lg bg-muted p-4">Loading receipt…</output>}
    {url && <div className="max-h-[55dvh] overflow-auto rounded-lg">
      <img className={zoom ? "w-[200%] max-w-none" : "w-full"} alt="Expense receipt" src={url} referrerPolicy="no-referrer"
        onLoad={() => setLoaded(true)} onError={() => setFailed(true)} />
    </div>}
    {loaded && <Button variant="ghost" type="button" className="min-h-11" onClick={() => setZoom(!zoom)}>{zoom ? "Fit width" : "Zoom in"}</Button>}
  </div>;
}

export function ReceiptPreview({ row, close }: Readonly<{ row: FinanceRow; close: () => void }>) {
  const [index, setIndex] = useState(0);
  const receipts = row.receipts.filter(r => r.expense_id === row.id);
  const current = receipts[index];
  return <Dialog open onOpenChange={open => { if (!open) close(); }}>
    <DialogContent className="grid-cols-1 gap-3 p-4 [&>button]:min-h-11 [&>button]:min-w-11">
      <DialogTitle className="pr-12">Receipt · {formatGbp(Number(row.amount))}</DialogTitle>
      <DialogDescription>{[row.job_number, row.job_reg, row.category].filter(Boolean).join(" · ")}</DialogDescription>
      {receipts.length > 1 && <div className="flex flex-wrap items-center justify-between gap-1">
        <Button type="button" variant="outline" className="min-h-11" disabled={!index} onClick={() => setIndex(index - 1)}>Previous</Button>
        <span aria-live="polite">{index + 1} of {receipts.length}</span>
        <Button type="button" variant="outline" className="min-h-11" disabled={index === receipts.length - 1} onClick={() => setIndex(index + 1)}>Next</Button>
      </div>}
      {current ? <ReceiptImage key={current.id} receipt={current} /> : <p role="alert">No receipt available for this expense.</p>}
    </DialogContent>
  </Dialog>;
}
