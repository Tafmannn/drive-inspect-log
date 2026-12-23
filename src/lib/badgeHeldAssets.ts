// Staging-only artwork awaiting rights clearance. Production builds alias this
// module to noBadgeExtension.ts. To release a badge, move its file to
// ../assets/badge-extension; the resolver finds it there without a code change.
export const expansion = import.meta.glob<string>("../assets/badge-held/*.webp", {
  eager: true, import: "default", query: "?no-inline",
});
