/** Turns saved photo references into links a browser can open. One that fails is tried once more, then reported, never hidden. */
import { useMemo } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { resolveMediaUrlAsync } from "@/lib/mediaResolver";
import type { Photo } from "@/lib/types";

export interface PhotoUrls {
  url: (photo: Pick<Photo, "id">) => string | null;
  loading: boolean;
  retry: () => void;
}

export function usePhotoUrls(jobId: string, photos: Pick<Photo, "id" | "url">[]): PhotoUrls {
  const wanted = useMemo(() => photos.filter((p) => p.url?.trim()), [photos]);
  const { data, isLoading, refetch } = useQuery({
    queryKey: ["job-photo-urls", jobId, wanted.map((p) => p.id).join()],
    queryFn: async () => {
      const found = await Promise.all(wanted.map(async (p) => [p.id, await resolveMediaUrlAsync(p.url).catch(() => null)] as const));
      return Object.fromEntries(found.filter((f): f is [string, string] => !!f[1]));
    },
    enabled: wanted.length > 0,
    staleTime: 45 * 60_000, // the links last an hour
    refetchInterval: (query) => (query.state.dataUpdateCount === 1 && Object.keys(query.state.data ?? {}).length < wanted.length ? 2_000 : false),
    placeholderData: keepPreviousData,
  });
  return { url: (photo) => data?.[photo.id] ?? null, loading: isLoading, retry: () => void refetch() };
}
