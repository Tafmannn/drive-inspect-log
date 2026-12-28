import { Info } from "lucide-react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { TooltipProvider, Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";

const help = {
  method: ["Payment method", "Choose how the driver earns their base pay.", "Check the signed agreement. If one fee covers the first miles, use Flat fee + mileage. A separate per-mile component can change the total."],
  terms: ["Payment terms", "The settlement cycle groups earnings for review.", "Weekly and monthly describe how earnings are grouped. Choosing a cycle does not send money. Check whether the agreed rates include VAT before entering a percentage."],
  mileage: ["Flat fee + mileage", "The flat fee covers the first miles. Only the remaining miles earn the extra rate.", "Example with 175 planned miles, £25 covering 50 miles and 30p per extra mile. The remaining 125 miles add £37.50, giving £62.50 before extras. Use 0.30 for 30p in GBP."],
  hybrid: ["Hybrid pay", "The selected base components are added together.", "Check that each component is due under the agreement. A flat fee plus a rate for every mile differs from a flat fee that already covers some miles."],
  abort: ["Aborted jobs", "Choose what the driver earns when a job is aborted.", "Check the agreed terms for a stopped movement. The amount paid to the driver can differ from the amount invoiced to the client."],
  claims: ["Claim rules", "These rules govern reimbursement of driver expenses.", "Check who paid the expense and which costs the agreement covers. A receipt shows what was spent. Review eligibility separately."]
} as const;

export function AgreementHelp({ topic }: { readonly topic: keyof typeof help }) {
  const [label, summary, detail] = help[topic];
  return <TooltipProvider><Popover>
    <Tooltip>
      <TooltipTrigger asChild>
        <PopoverTrigger asChild>
          <button type="button" aria-label={`Help with ${label}`} className="inline-flex h-10 w-10 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:text-primary focus-visible:ring-2 focus-visible:ring-ring">
            <Info aria-hidden="true" size={16} />
          </button>
        </PopoverTrigger>
      </TooltipTrigger>
      <TooltipContent className="max-w-[16rem]">{summary}</TooltipContent>
    </Tooltip>
    <PopoverContent aria-label={label} align="end" collisionPadding={12} className="w-80 max-w-[calc(100vw-24px)] max-h-[65dvh] overflow-y-auto space-y-2 text-sm">
      <strong>{label}</strong>
      <p>{summary}</p>
      <p className="text-muted-foreground">{detail}</p>
    </PopoverContent>
  </Popover></TooltipProvider>;
}
