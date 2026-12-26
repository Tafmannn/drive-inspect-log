/**
 * What one job made. Pure.
 *
 * Uses the profitability page's own sum (computeJobMargin). Here a total is only
 * shown once the price, the driver's pay and fuel are all known: a cost nobody
 * has recorded is a blank, never £0.
 */
import { FUEL_CATEGORY } from "@/lib/fuelPolicy";
import { computeJobMargin } from "../../hooks/useControlProfitabilityData";
import type { Billing } from "./story";

export interface MoneyInput {
  price: number | null | undefined;
  routeMiles: number | null;
  hasDriver: boolean;
  /** Undefined while loading, null when they could not be loaded. */
  expenses: { category: string; amount: number }[] | null | undefined;
  /** Costs passed on to the client on a live invoice. */
  recharged: number | null | undefined;
  /** An unverified rate, for estimates only. Null when the lookup was refused or failed. */
  pay: { totals?: import("@/features/driver-pay/jobCosts").JobAmounts; rate: number | null; basis: string | null } | null | undefined;
}

export interface MoneyLine { key: string; label: string; amount: number | null; /** Shown in place of an amount. */ blank?: string; note?: string }
export interface JobMoney {
  lines: MoneyLine[];
  /** Null when any part is unknown. */
  left: number | null;
  fuelMissing: boolean;
  /** Why there is no total. Null when there is one, or while loading. */
  why: string | null;
}

const list = (items: string[]) => items.join(", ").replace(/, ([^,]*)$/, " and $1");

function payBlank({ hasDriver, pay, routeMiles }: MoneyInput): string {
  if (!hasDriver) return "No driver yet";
  if (pay === undefined) return "Checking";
  if (pay === null) return "Couldn't be loaded";
  if (pay.totals?.payPending) return "Review earnings";
  if (pay.rate == null || !pay.basis) return "No rate saved";
  if (pay.basis === "hourly") return "Paid by the hour";
  return pay.basis === "per_mile" && routeMiles == null ? "Route length not known" : "Not known";
}

function expenseGroups(expenses:MoneyInput["expenses"]) {
  const sum = (rows: { amount: number }[]) => rows.reduce((total, e) => total + (Number(e.amount) || 0), 0);
  const isFuel = (e: { category: string }) => e.category.trim().toLowerCase() === FUEL_CATEGORY.toLowerCase();
  const fuel = expenses?.filter(isFuel) ?? [];
  const others = new Map<string, number>();
  for (const e of expenses ?? []) if (!isFuel(e)) others.set(e.category, (others.get(e.category) ?? 0) + (Number(e.amount) || 0));

  return {fuel,others,total:sum(expenses??[]),fuelTotal:sum(fuel)};
}

function costStatus(input:MoneyInput,driverCost:number|null,margin:number,fuelMissing:boolean,price:number|null){
  const {expenses,recharged,pay}=input;
  const loading = expenses === undefined || recharged === undefined || (input.hasDriver && pay === undefined);
  const unknown = [
    ...(pay?.totals?.incomplete ? ["the outstanding ledger items"] : []),
    ...(price == null ? ["a price"] : []),
    ...(driverCost == null ? ["the driver's pay"] : []),
    ...(fuelMissing ? ["fuel"] : []),
  ];
  const failed = expenses === null || recharged === null;
  const left = !loading && !failed && !unknown.length ? margin : null;
  return {
    fuelMissing, left,
    why: unknownReason(loading,left,failed,unknown),
  };
}
function unknownReason(loading:boolean,left:number|null,failed:boolean,unknown:string[]) {
  if(loading||left!=null)return null;
  if(failed)return "There is no total because some costs couldn't be loaded.";
  return `The total stays blank until ${list(unknown)} ${unknown.length>1?"are":"is"} recorded, so a missing amount never counts as £0.`;
}
function fuelBlank(expenses:MoneyInput["expenses"]){
  if(expenses===undefined)return "Checking";
  return expenses===null?"Couldn't be loaded":"Not recorded";
}

export function jobMoney(input: MoneyInput): JobMoney {
  const { expenses, recharged, pay } = input;
  const price = input.price != null && Number(input.price) > 0 ? Number(input.price) : null; // £0 means it was never set
  const {fuel,others,total,fuelTotal}=expenseGroups(expenses);
  const payNote=pay?.totals?"Approved ledger earnings":"Estimate from their saved rate";
  const sums = computeJobMargin({
    totalPrice: price, routeDistanceMiles: input.routeMiles, loggedExpenses: pay?.totals?.expenses ?? total, rechargedRevenue: recharged ?? 0,
    driverPayRate: input.hasDriver ? pay?.rate ?? null : null, driverPayBasis: input.hasDriver ? pay?.basis ?? null : null,
  });
  const fuelMissing = !!expenses && fuel.length === 0;
  return {
    ...costStatus(input,sums.driverCost,sums.margin,fuelMissing,price),
    lines: [
      { key: "price", label: "Agreed price", amount: price, blank: "Not set" },
      ...(recharged ? [{ key: "recharged", label: "Costs billed to the client", amount: recharged }] : []),
      { key: "pay", label: "Driver pay", amount: sums.driverCost, blank: payBlank(input), note: sums.driverCost != null ? payNote : undefined },
      ...(pay?.totals ? [{
        key: "recognised", label: "Expenses counted", amount: pay.totals.expenses,
        note: "Includes company costs and approved driver reimbursements. Open Expenses to check individual receipts.",
      }] : [
      { key: "fuel", label: "Fuel", amount: fuel.length ? fuelTotal : null, blank: fuelBlank(expenses) },
      ...[...others].map(([category, amount]) => ({ key: `other:${category}`, label: category, amount })),
      ]),
    ],
  };
}

/** The first thing between a closed job and being paid, in the order the office fixes them. */
export function billingState(job: { status: string; total_price?: number | null; client_id?: string | null }, invoiced: boolean | undefined, selfBilled: boolean | undefined): Billing {
  if (job.status !== "completed" || invoiced === undefined) return null;
  if (invoiced) return "invoiced";
  if (!(Number(job.total_price) > 0)) return "no-price";
  if (!job.client_id) return "no-client";
  if (selfBilled === undefined) return null;
  return selfBilled ? "their-invoice" : "not-invoiced";
}
