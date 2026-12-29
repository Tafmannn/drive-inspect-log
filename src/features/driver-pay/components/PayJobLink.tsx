import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { leavePay } from "../usePayMemory";

/** Opens a job. Back from it returns to this section, organisation, dates and filters, not to the start of Driver Pay. */
export function PayJobLink({ job, className, children }: Readonly<{ job: string; className?: string; children: ReactNode }>) {
  const { pathname, search, key } = useLocation(), here = pathname + search;
  return <Link to={`/jobs/${job}?from=${encodeURIComponent(here)}`} state={{ backTo: here }} onClick={() => leavePay(key)} className={className}>{children}</Link>;
}
