import { ChevronDown } from "lucide-react";

export function RecordFilter({value,options,change}:{value:string;options:string[];change:(next:string)=>void}) {
  return <div className="pay-filter" role="group" aria-label="Filter records">
    {options.map(option=><button key={option} aria-pressed={option===value}
      type="button" onClick={()=>change(option)}>{option}</button>)}
  </div>;
}

// Keep a single accessible table. Only secondary fields are folded on phones.
export function RecordToggle({label}:{label:string}) {
  return <td className="pay-fold">
    <details><summary>{label}<ChevronDown aria-hidden="true"/></summary></details>
  </td>;
}
