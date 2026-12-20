// Grouped "Photo uploads" status overview shown above the per-job list
// on the Pending Uploads screen. Purely presentational — reads the same
// JobUploadSummary[] the screen already loaded via getPendingUploadsByJob,
// so it adds no extra IndexedDB reads and no new transport/queue behaviour.

import { TONE_CLASS, uploadTone } from "@/lib/statusTones";
import { AlertTriangle, ShieldAlert, Upload } from "lucide-react";
import type { JobUploadSummary } from "@/lib/pendingUploads";
import { summarisePhotoUploadsStatus } from "@/lib/photoUploadsStatusSummary";

interface Props {
  jobs: JobUploadSummary[];
}

export function PhotoUploadsStatusGroup({ jobs }: Props) {
  const totals = summarisePhotoUploadsStatus(jobs);
  if (totals.jobCount === 0) return null;

  const groups = [
    {
      key: "pending",
      label: "pending",
      count: totals.pendingCount,
      icon: Upload,
      className:
        TONE_CLASS[uploadTone("pending")],
    },
    {
      key: "failed",
      label: "will retry",
      count: totals.failedCount,
      icon: AlertTriangle,
      className:
        TONE_CLASS[uploadTone("failed")],
    },
    {
      key: "needs-attention",
      label: "need attention",
      count: totals.needsAttentionCount,
      icon: ShieldAlert,
      className:
        TONE_CLASS[uploadTone("needs_attention")],
    },
  ].filter((g) => g.count > 0);

  if (groups.length === 0) return null;

  return (
    <div
      className="p-3 rounded-xl bg-card border border-border shadow-sm"
      data-testid="photo-uploads-status-group"
    >
      <div className="flex items-center justify-between mb-2">
        <p className="text-[13px] font-medium text-foreground">
          Photo uploads
        </p>
        <span className="text-[11px] text-muted-foreground">
          {totals.jobCount} job{totals.jobCount !== 1 ? "s" : ""}
        </span>
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {groups.map(({ key, label, count, icon: Icon, className }) => (
          <span
            key={key}
            className={[
              "inline-flex items-center gap-1 px-2 py-1 rounded-md border text-[11px] font-medium",
              className,
            ].join(" ")}
            data-testid={`photo-uploads-status-${key}`}
          >
            <Icon className="w-3 h-3 stroke-[2.5]" />
            {count} {label}
          </span>
        ))}
      </div>
    </div>
  );
}
