import type { ContributionLine } from "./workspaceApi";

export interface JobAmounts {
  remuneration: number;
  expenses: number;
  incomplete: boolean;
  payPending: boolean;
}

// A split job can have several payees and an unallocated expense row.
// Add minor units before converting the complete job to pounds.
export function groupJobCosts(lines: ContributionLine[]): Map<string, JobAmounts> {
  const sums = new Map<string, JobAmounts>();
  for (const row of lines) {
    const cost = sums.get(row.job_id) ?? { remuneration: 0, expenses: 0, incomplete: false, payPending: false };
    if (![row.remuneration_minor,row.expenses_minor].every(v => /^-?\d+$/.test(v))) throw new Error("Invalid ledger amount");
    cost.remuneration += Number(row.remuneration_minor);
    cost.expenses += Number(row.expenses_minor);
    if (!Number.isSafeInteger(cost.remuneration) || !Number.isSafeInteger(cost.expenses)) throw new Error("Amount exceeds display limit");
    cost.incomplete ||= row.issues.length > 0;
    cost.payPending ||= row.issues.some(issue => !issue.includes("expense"));
    sums.set(row.job_id, cost);
  }
  for (const cost of sums.values()) {
    cost.remuneration /= 100;
    cost.expenses /= 100;
  }
  return sums;
}

export async function fetchJobCosts(ids: string[]) {
  if (!ids.length) return new Map<string, JobAmounts>();
  const { payRpc } = await import("./workspaceApi");
  const amounts = new Map<string, JobAmounts>();
  for (let offset=0; offset<ids.length; offset+=250) {
    const rows = await payRpc("driver_pay_job_costs",{p_jobs:ids.slice(offset,offset+250)});
    for (const [id,value] of groupJobCosts(rows)) amounts.set(id,value);
  }
  return amounts;
}
