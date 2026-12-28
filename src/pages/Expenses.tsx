import { useState } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { cameFrom, childLink, resolveBackTarget } from "@/lib/navigationUtils";
import { AppHeader } from "@/components/AppHeader";
import { BottomNav } from "@/components/BottomNav";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useExpenses, useExpenseTotals, useJobExpenses } from "@/hooks/useExpenses";
import { useJob } from "@/hooks/useJobs";
import { useDriverGate } from "@/hooks/useDriverGate";
import { useAuth } from "@/context/AuthContext";
import { EXPENSE_CATEGORIES } from "@/lib/expenseApi";
import { DashboardSkeleton } from "@/components/DashboardSkeleton";
import { ListLoadError } from "@/components/ListLoadError";
import { ExpenseDraftCards } from "@/components/ExpenseDraftCards";
import { UKPlate } from "@/components/UKPlate";
import { formatGbp } from "@/lib/formatDisplay";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { ChevronRight, Plus, ReceiptPoundSterling as Receipt, Filter, ArrowLeft, ExternalLink, Paperclip } from "lucide-react";

const DATE_RANGES = [
  { label: "Today", value: "today" },
  { label: "7 days", value: "7" },
  { label: "30 days", value: "30" },
  { label: "All", value: "all" },
] as const;

function getDateFrom(range: string): string | undefined {
  if (range === "all") return undefined;
  const d = new Date();
  if (range === "today") return d.toISOString().slice(0, 10);
  d.setDate(d.getDate() - Number(range));
  return d.toISOString().slice(0, 10);
}

export const Expenses = () => {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const scopedJobId = searchParams.get("jobId") || "";
  const isScoped = Boolean(scopedJobId);
  const { isAdmin, isSuperAdmin, user } = useAuth();
  const gate = useDriverGate();

  const [dateRange, setDateRange] = useState("30");
  const [categoryFilter, setCategoryFilter] = useState("all");
  const [showFilters, setShowFilters] = useState(false);

  const { data: scopedJob } = useJob(scopedJobId);
  const { data: scopedExpenses, isLoading: scopedLoading, isError: scopedError, refetch: refetchScoped } =
    useJobExpenses(scopedJobId);

  const isDriverOnly = gate.isDriverOnly;

  // Global list. A driver sees only the expenses on jobs assigned to them: the
  // expenses RLS policy (expenses_select_scoped, via driver_owns_job) enforces that
  // in the database, so no client-side filter is needed. This used to filter on
  // expenses.driver_id, but nothing ever sets that column (every expense has it
  // NULL), so every driver's list was empty. See src/test/expenses-driver-view.test.tsx.
  const globalFilters = isScoped
    ? undefined
    : {
        dateFrom: getDateFrom(dateRange),
        category: categoryFilter !== "all" ? categoryFilter : undefined,
      };
  const { data: globalExpenses, isLoading: globalLoading, isError: globalError, refetch: refetchGlobal } =
    useExpenses(globalFilters);
  const { data: totals } = useExpenseTotals();

  const expenses = isScoped ? scopedExpenses : globalExpenses;
  const driverTotal = (globalExpenses ?? []).reduce((s, e) => s + Number(e.amount ?? 0), 0);

  const isLoading = isScoped ? scopedLoading : globalLoading;
  const isError = isScoped ? scopedError : globalError;
  const online = useOnlineStatus();
  // A failed fetch while offline is NOT "no expenses".
  const refetch = isScoped ? refetchScoped : refetchGlobal;

  const fmt = formatGbp;

  const jobRef = scopedJob?.external_job_number?.trim() || "Ref pending";
  const pageTitle = isScoped ? "Job expenses" : "Expenses";

  const { pathname, search, state } = useLocation();
  /** The form comes back to this list, which still knows the way back to the job. */
  const formLink = (path: string) => childLink(path, new URLSearchParams(isScoped ? searchParams : undefined), pathname + search).to;
  const handleBack = () => {
    const fromParam = resolveBackTarget(searchParams, "");
    if (fromParam) {
      if (cameFrom(state, fromParam)) void navigate(-1);
      else void navigate(fromParam);
    } else if (isScoped) {
      navigate(`/jobs/${scopedJobId}`);
    } else {
      navigate("/");
    }
  };

  return (
    <div className="min-h-screen bg-background pb-[calc(6rem+env(safe-area-inset-bottom))]">
      <AppHeader title={pageTitle} showBack onBack={handleBack} />

      <div className="p-4 space-y-4 max-w-lg lg:max-w-3xl mx-auto page-enter">
        {/* Scoped mode banner */}
        {isScoped && scopedJob && (
          <div className="p-4 rounded-2xl bg-card border space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <Badge variant="outline" className="text-sm font-medium">{jobRef}</Badge>
                <UKPlate reg={scopedJob.vehicle_reg} size="compact" />
              </div>
              <span className="text-xs text-muted-foreground">
                {[scopedJob.pickup_city, scopedJob.delivery_city].filter(Boolean).join(" → ")}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {!isDriverOnly && (
                <Button
                  variant="ghost"
                  size="sm"
                  className="text-xs min-h-11 px-2 text-muted-foreground"
                  onClick={() => navigate("/expenses")}
                >
                  <ExternalLink className="h-3 w-3 mr-1" /> View all expenses
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                className="text-xs min-h-11 px-2 text-muted-foreground"
                onClick={() => { if (resolveBackTarget(searchParams, "").startsWith(`/jobs/${scopedJobId}`)) handleBack(); else void navigate(`/jobs/${scopedJobId}`); }}
              >
                <ArrowLeft className="h-3 w-3 mr-1" /> Back to job
              </Button>
            </div>
          </div>
        )}

        {isScoped && !isError && scopedExpenses && (
          <section className="rounded-2xl border bg-card p-4" aria-label="Expense summary">
            <p className="text-sm text-muted-foreground">Total logged</p>
            <p className="text-3xl font-semibold tabular-nums tracking-tight">
              {fmt(scopedExpenses.reduce((sum, item) => sum + Math.round(Number(item.amount) * 100), 0) / 100)}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">{scopedExpenses.length} logged · {scopedExpenses.filter(item => item.receipts.length === 0).length} without a receipt</p>
          </section>
        )}
        {isScoped && (
          <Button className="min-h-12 w-full gap-2" onClick={() => void navigate(formLink(`/expenses/new?jobId=${scopedJobId}`))}>
            <Plus className="h-5 w-5" />Add expense
          </Button>
        )}

        {/* Totals — global mode, admin only (org-wide) */}
        {!isScoped && !isDriverOnly && (
          <div className="grid grid-cols-3 gap-3">
            {[
              { label: "Today", value: totals?.today },
              { label: "This Week", value: totals?.thisWeek },
              { label: "This Month", value: totals?.thisMonth },
            ].map(t => (
              <div key={t.label} className="p-3 rounded-xl bg-card border border-border text-center">
                <p className="text-[13px] text-muted-foreground uppercase tracking-wide">{t.label}</p>
                <p className="text-base font-semibold text-foreground tabular-nums">{t.value == null ? "—" : fmt(t.value)}</p>
              </div>
            ))}
          </div>
        )}

        {/* Totals — driver's own spend for the selected range */}
        {!isScoped && isDriverOnly && (
          <div className="p-3 rounded-xl bg-card border border-border text-center">
            <p className="text-[13px] text-muted-foreground uppercase tracking-wide">
              Your spend · {DATE_RANGES.find(r => r.value === dateRange)?.label ?? ""}
            </p>
            <p className="text-lg font-semibold text-foreground tabular-nums">{globalExpenses ? fmt(driverTotal) : "—"}</p>
          </div>
        )}

        {/* Filters — global mode (drivers get date + category too) */}
        {!isScoped && (
          <>
            <div className="flex items-center gap-2">
              <Button variant="outline" size="sm" onClick={() => setShowFilters(f => !f)} className="min-h-[44px] rounded-lg">
                <Filter className="w-4 h-4 mr-1" /> Filters
              </Button>
              <div className="flex gap-2 flex-1 overflow-x-auto">
                {DATE_RANGES.map(r => (
                  <Button
                    key={r.value}
                    size="sm"
                    variant={dateRange === r.value ? "default" : "outline"}
                    onClick={() => setDateRange(r.value)}
                    className="text-[13px] min-h-[44px] rounded-lg"
                  >
                    {r.label}
                  </Button>
                ))}
              </div>
            </div>

            {showFilters && (
              <div className="p-4 rounded-xl bg-card border border-border">
                <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                  <SelectTrigger><SelectValue placeholder="All categories" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All Categories</SelectItem>
                    {EXPENSE_CATEGORIES.map(c => (
                      <SelectItem key={c} value={c}>{c}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            )}
          </>
        )}

        {/* Drafts kept on this phone ("Keep Draft"), resumable */}
        <ExpenseDraftCards userId={user?.id} jobId={scopedJobId || undefined} />

        {/* List — scoped job, admin global, or a driver's own expenses */}
        {(
          <>
            {isLoading && <DashboardSkeleton />}

            {!isLoading && (!expenses || expenses.length === 0) && isError && (
              <ListLoadError noun="expenses" online={online} onRetry={refetch} />
            )}

            {!isLoading && (!expenses || expenses.length === 0) && !isError && (
              <div className="text-center py-12">
                <Receipt className="w-12 h-12 mx-auto text-muted-foreground mb-3 stroke-[2]" />
                <p className="text-sm text-muted-foreground">
                  {isScoped ? "No expenses logged for this job yet" : "No expenses found"}
                </p>
              </div>
            )}

            {expenses?.map(e => {
              const hasReceipts = e.receipts.length > 0;
              return (
                <div
                  key={e.id}
                  role="button"
                  tabIndex={0}
                  className="p-3 rounded-xl bg-card border border-border shadow-sm space-y-1.5 cursor-pointer active:bg-muted/50 transition-colors"
                  onClick={() => void navigate(isScoped ? formLink(`/expenses/${e.id}/edit?jobId=${scopedJobId}`) : `/expenses/${e.id}/edit`)}
                  onKeyDown={(ev) => {
                    if (ev.key === "Enter" || ev.key === " ") {
                      ev.preventDefault();
                      void navigate(isScoped ? formLink(`/expenses/${e.id}/edit?jobId=${scopedJobId}`) : `/expenses/${e.id}/edit`);
                    }
                  }}
                >
                  <div className="flex items-center gap-2">
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold">{e.category}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                        <span>{new Date(e.date).toLocaleDateString("en-GB")}</span>
                        {hasReceipts ? (
                          <span className="inline-flex items-center gap-1">
                            <Paperclip className="h-3 w-3" />{e.receipts.length} {e.receipts.length === 1 ? "receipt" : "receipts"}
                          </span>
                        ) : <span>No receipt</span>}
                      </div>
                    </div>
                    <span className="text-base font-semibold tabular-nums">{fmt(Number(e.amount))}</span>
                    <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-muted-foreground" />
                  </div>
                  {e.label && (
                    <p className="text-xs text-muted-foreground truncate">{e.label}</p>
                  )}
                </div>
              );
            })}

            {/* Drivers add expenses from a job (no global add), so guide them. */}
            {isDriverOnly && !isScoped && (
              <p className="text-xs text-muted-foreground text-center pt-1">
                To add an expense, open the relevant job and tap “Expenses”.
              </p>
            )}

            {/* Admin FAB for global mode */}
            {!isScoped && !isDriverOnly && (
              <div className="fixed bottom-[calc(5rem+env(safe-area-inset-bottom))] right-[max(1rem,env(safe-area-inset-right))] z-40">
                <Button
                  size="lg"
                  className="rounded-full shadow-lg h-14 w-14 p-0 min-h-[44px] min-w-[44px]"
                  onClick={() => navigate("/expenses/new")}
                >
                  <Plus className="w-6 h-6 stroke-[2]" />
                </Button>
              </div>
            )}
          </>
        )}
      </div>

      <BottomNav />
    </div>
  );
};
