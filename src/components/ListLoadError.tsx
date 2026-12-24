import { AlertCircle } from "lucide-react";
import { Button } from "@/components/ui/button";
import { OfflineListState } from "@/components/OfflineListState";

export function ListLoadError({ noun, online = true, onRetry }: {
  noun: string; online?: boolean; onRetry: () => unknown;
}) {
  if (!online) return <OfflineListState noun={noun} />;
  return (
    <div role="alert" className="text-center py-12 space-y-3">
      <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-full bg-danger-soft ring-1 ring-destructive/15"><AlertCircle className="h-7 w-7 text-destructive" strokeWidth={2.25} aria-hidden /></span>
      <p className="text-sm font-semibold">Unable to load {noun}</p>
      <p className="text-sm text-muted-foreground">Please retry. This does not mean there are no records.</p>
      <Button type="button" variant="outline" onClick={() => void onRetry()} className="min-h-11">Try again</Button>
    </div>
  );
}
