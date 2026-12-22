import { AppHeader } from "@/components/AppHeader";
import { JobCard } from "@/components/JobCard";
import { BottomNav } from "@/components/BottomNav";
import { DashboardSkeleton } from "@/components/DashboardSkeleton";
import { PullToRefresh } from "@/components/PullToRefresh";
import { ListLoadError } from "@/components/ListLoadError";
import { useOnlineStatus } from "@/hooks/useOnlineStatus";
import { useNavigate } from "react-router-dom";
import { useCompletedJobs } from "@/hooks/useJobs";
import { useDriverGate } from "@/hooks/useDriverGate";
import { Clock } from "lucide-react";

export const CompletedJobs = () => {
  const navigate = useNavigate();
  const { data: jobs, isLoading, isError, refetch } = useCompletedJobs();
  const online = useOnlineStatus();
  const gate = useDriverGate();

  // Scope to driver's own jobs if driver-only
  const filteredJobs = (gate.isDriverOnly && gate.driverProfileId && jobs)
    ? jobs.filter(j => j.driver_id === gate.driverProfileId)
    : jobs;

  return (
    <div className="min-h-screen bg-background pb-20">
      <AppHeader title="Last 14 Days" showBack onBack={() => navigate('/')} />
      <PullToRefresh onRefresh={() => refetch()}>
      <div className="p-4 max-w-lg lg:max-w-3xl mx-auto page-enter">
        {isLoading && <DashboardSkeleton />}
        {/* A failed fetch while offline is NOT an empty list — say so. */}
        {!isLoading && (!filteredJobs || filteredJobs.length === 0) && isError && (
          <ListLoadError noun="completed jobs" online={online} onRetry={refetch} />
        )}
        {!isLoading && (!filteredJobs || filteredJobs.length === 0) && !isError && (
          <div className="text-center py-12 space-y-3">
            <Clock className="w-12 h-12 mx-auto text-muted-foreground stroke-[1.5]" />
            <p className="text-sm text-muted-foreground">
              No completed jobs in the last 14 days.
            </p>
          </div>
        )}
        {filteredJobs?.map((job) => (
          <JobCard
            key={job.id}
            jobRef={job.external_job_number?.trim() || "ref pending"}
            reg={job.vehicle_reg}
            vehicle={{ make: job.vehicle_make, model: job.vehicle_model, colour: job.vehicle_colour, year: job.vehicle_year }}
            status={job.status}
            route={{
              pickupAddress: [job.pickup_address_line1, job.pickup_city, job.pickup_postcode].filter(Boolean).join(', '),
              deliveryAddress: [job.delivery_address_line1, job.delivery_city, job.delivery_postcode].filter(Boolean).join(', '),
            }}
            hasPickupInspection={job.has_pickup_inspection}
            hasDeliveryInspection={job.has_delivery_inspection}
            ctaLabel="View POD"
            // Drivers get a record-only highlight once the job is completed:
            // no POD, no job detail, no navigation/call actions.
            readOnly={gate.isDriverOnly}
            onPrimaryAction={gate.isDriverOnly ? undefined : () => navigate(`/jobs/${job.id}/pod`)}
            onCardClick={gate.isDriverOnly ? undefined : () => navigate(`/jobs/${job.id}`)}
          />
        ))}
      </div>
      </PullToRefresh>
      <BottomNav />
    </div>
  );
};
