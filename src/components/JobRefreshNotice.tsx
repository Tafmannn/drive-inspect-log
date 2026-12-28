export function JobRefreshNotice({ online, retry }: { online: boolean; retry: () => unknown }) {
  return (
    <div role="status" className="flex items-center gap-3 rounded-xl border bg-muted px-3 py-2 text-sm">
      <span className="flex-1">
        {online ? "Jobs could not refresh." : "You’re offline."} Showing the last update. Assignments may have changed.
      </span>
      {online && (
        <button type="button" onClick={() => void retry()} className="min-h-11 px-2 font-semibold text-primary">
          Try again
        </button>
      )}
    </div>
  );
}
