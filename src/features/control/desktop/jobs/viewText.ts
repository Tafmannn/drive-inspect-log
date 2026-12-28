/** What each view is called on a desktop, and what an empty one means. */
import type { JobsView } from "../../pages/jobs/jobsView";

export const VIEW_TEXT: Record<JobsView, { label: string; empty: string }> = {
  queues: { label: "Current jobs", empty: "There are no current jobs. New jobs show here as soon as they are added." },
  attention: { label: "Needs attention", empty: "Nothing needs you right now." },
  unassigned: { label: "Unassigned", empty: "Every job has a driver." },
  stale: { label: "Stale", empty: "Jobs show here when nothing has happened to them for 24 hours." },
  evidence: { label: "Missing evidence", empty: "No finished job from the last 7 days is missing an inspection." },
  ready: { label: "Awaiting collection", empty: "No jobs are awaiting collection." },
  moving: { label: "In progress", empty: "No collections or deliveries are in progress." },
  today: { label: "Completed today", empty: "No jobs have been completed today." },
  active: { label: "Active", empty: "No jobs are active." },
  review: { label: "POD review", empty: "No PODs are waiting for review." },
  completed: { label: "Completed", empty: "No jobs have been completed yet." },
  cancelled: { label: "Cancelled", empty: "No jobs have been cancelled." },
  aborts: { label: "Aborts", empty: "" },
  all: { label: "All jobs", empty: "There are no jobs yet." },
};
