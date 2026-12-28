import { JobRefreshNotice } from "@/components/JobRefreshNotice";
import { useJobActionChoices } from "@/components/JobActionChoices";
/**
 * My Jobs — Decision-optimized driver launcher.
 * Uses DriverJobSummary model for each card.
 */
import { useState } from "react";
import { AppHeader } from "@/components/AppHeader";
import { BottomNav } from "@/components/BottomNav";
import { useNavigate } from "react-router-dom";
import { Plus, Truck, Phone, Navigation } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DashboardSkeleton } from "@/components/DashboardSkeleton";
import { DriverJobCard } from "@/components/DriverJobCard";
import { SwipeableRow, type SwipeAction } from "@/components/SwipeableRow";
import { PullToRefresh } from "@/components/PullToRefresh";
import { PushOptIn } from "@/components/PushOptIn";
import { ListLoadError } from "@/components/ListLoadError";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { DeviationPrompt } from "@/components/DeviationPrompt";
import { type DriverJobSummary } from "@/lib/driverJobSummary";
import { useDriverJobSummaries } from "@/features/driver/useDriverJobSummaries";
import { logDeviation } from "@/lib/deviationApi";
import { useAuth } from "@/context/AuthContext";
import { RoleScope } from "@/components/ui-kit";

export const JobList = () => {
  const navigate = useNavigate();
  const choices = useJobActionChoices();
  const { user, isAdmin, isSuperAdmin } = useAuth();
  const { summaries, isLoading, isError, refetch, isDriverOnly } = useDriverJobSummaries();
  const online = useOnlineStatus();
  const [deviation, setDeviation] = useState<{
    target: DriverJobSummary;
    recommended: DriverJobSummary;
  } | null>(null);

  const handleJobAction = (summary: DriverJobSummary) => {
    // If blocked or review-only, go directly
    if (summary.priority_state === "blocked" || summary.workflow_state === "pending_review" || summary.workflow_state === "terminal") {
      navigate(summary.primary_cta.route);
      return;
    }

    // Check deviation: is this not the recommended job?
    const recommended = summaries.find(s => s.is_recommended);
    if (recommended && recommended.job_id !== summary.job_id) {
      setDeviation({ target: summary, recommended });
      return;
    }

    navigate(summary.primary_cta.route);
  };

  const handleDeviationConfirm = async (reason: string, notes: string) => {
    if (!deviation) return;
    try {
      await logDeviation({
        jobId: deviation.target.job_id,
        recommendedJobId: deviation.recommended.job_id,
        reason,
        notes: notes || undefined,
        driverId: user?.id,
      });
    } catch { /* Non-blocking */ }
    const route = deviation.target.primary_cta.route;
    setDeviation(null);
    navigate(route);
  };

  return (
    <div className="min-h-screen bg-background pb-20">
      <AppHeader title="My Jobs" showBack onBack={() => navigate("/")}>
        <RoleScope admin>
          <Button
            size="sm"
            variant="ghost"
            className="min-h-[44px] min-w-[44px] text-muted-foreground hover:bg-muted"
            onClick={() => navigate("/jobs/new")}
          >
            <Plus className="w-6 h-6 stroke-[2]" />
          </Button>
        </RoleScope>
      </AppHeader>

      <PullToRefresh onRefresh={() => refetch()}>
      <div className="p-4 max-w-lg lg:max-w-3xl mx-auto page-enter">
        {/* One-time nudge for drivers to enable job-assignment notifications */}
        {isDriverOnly && (
          <div className="mb-3">
            <PushOptIn variant="prompt" />
          </div>
        )}
        {isLoading && <DashboardSkeleton />}
        {!isLoading && summaries.length > 0 && (isError || !online) && <JobRefreshNotice online={online} retry={refetch} />}

        {/* A failed fetch while offline is NOT an empty list — say so. */}
        {!isLoading && summaries.length === 0 && isError && (
          <ListLoadError noun="jobs" online={online} onRetry={refetch} />
        )}

        {!isLoading && summaries.length === 0 && !isError && (
          <div className="text-center py-12 space-y-4">
            <Truck className="w-12 h-12 mx-auto text-muted-foreground stroke-[1.5]" />
            <div className="space-y-1">
              <p className="text-sm font-medium text-foreground">No jobs assigned</p>
              <p className="text-[13px] text-muted-foreground">
                {isDriverOnly
                  ? "Your admin will assign work when ready."
                  : "No active jobs found."
                }
              </p>
            </div>
            <RoleScope admin>
              <Button onClick={() => navigate("/jobs/new")} className="min-h-[44px] rounded-lg">
                Create Job
              </Button>
            </RoleScope>
          </div>
        )}

        {summaries.map((summary) => {
          // Quick actions for whichever contact is relevant to the job's
          // current phase — same fields the card's own primary CTA is
          // derived from, so this never guesses ahead of the workflow.
          const swipeActions: SwipeAction[] = [
            {
              label: "Call",
              icon: <Phone className="h-4 w-4" />,
              className: "bg-success text-success-foreground",
              onAction: () => {
                choices.contact(summary.current_contact_phone);
              },
            },
            {
              label: "Navigate",
              icon: <Navigation className="h-4 w-4" />,
              className: "bg-primary text-primary-foreground",
              onAction: () => {
                choices.navigate(summary.nav_address);
              },
            },
          ].filter(action => action.label === "Call" ? !!summary.current_contact_phone : !!summary.nav_address);
          return (
            <SwipeableRow key={summary.job_id} actions={swipeActions} className="mb-3 rounded-2xl">
              <DriverJobCard
                summary={summary}
                onPrimaryAction={() => handleJobAction(summary)}
                onCardClick={() => navigate(`/jobs/${summary.job_id}`)}
              />
            </SwipeableRow>
          );
        })}
      </div>
      </PullToRefresh>

      {choices.dialog}
      {deviation && (
        <DeviationPrompt
          open={!!deviation}
          onClose={() => setDeviation(null)}
          onConfirm={handleDeviationConfirm}
          currentJobRef={deviation.recommended.job_ref}
          attemptedJobRef={deviation.target.job_ref}
          reason="Complete current job first"
        />
      )}

      <BottomNav />
    </div>
  );
};
