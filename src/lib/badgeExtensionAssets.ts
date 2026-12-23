// Vite provides URLs only. The browser requests the selected badge and the
// installed PWA precaches the same hashed files for offline use.
export const expansion = import.meta.glob<string>("../assets/badge-extension/*.webp", {
  eager: true, import: "default", query: "?no-inline",
});
