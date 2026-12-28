import { Button } from "@/components/ui/button";
import type { usePostingAmount } from "../usePostingAmount";
import { formatMinor, readableState, type Calculation } from "../workspaceApi";

function whyNot(error: unknown): string {
  const message = error instanceof Error ? error.message : "";
  if (/failed to fetch|network|load failed/i.test(message)) return "The connection was lost.";
  return readableState(message);
}

/** The parts of a calculation, adding up to its total. */
export function PayLines({ value }: Readonly<{ value: Calculation }>) {
  const money = (minor: string) => formatMinor({ ...value, gross_minor: minor });
  const vat = value.vat_minor && value.vat_minor !== "0" ? value.vat_minor : null;
  return <>
    {value.lines.map(line => <div key={line.kind} className="flex justify-between gap-3"><span>{line.kind.replace(/_/g, " ")}</span><span>{money(line.amount_minor)}</span></div>)}
    {vat && value.vat_mode !== "inclusive" && <div className="flex justify-between gap-3"><span>VAT</span><span>{money(vat)}</span></div>}
    {vat && value.vat_mode === "inclusive" && <p>Includes {money(vat)} VAT.</p>}
    {!!value.deferred_components?.length && <p>Daily or period entitlements are calculated separately.</p>}
  </>;
}

export function PostingAmount({ amount }: Readonly<{ amount: ReturnType<typeof usePostingAmount> }>) {
  if (amount.data) return <div className="space-y-1 text-sm"><strong>Will post · {formatMinor(amount.data)}</strong><PayLines value={amount.data}/></div>;
  if (amount.isError && !amount.isFetching) return <div className="space-y-2 text-sm">
    <p role="alert">This can't be approved until its amount is known. {whyNot(amount.error)}</p>
    <Button type="button" variant="outline" className="min-h-11" onClick={() => void amount.refetch()}>Try again</Button>
  </div>;
  return <output className="block text-sm">Working out the amount…</output>;
}
