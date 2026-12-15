/** Keep the actual PDF bytes in every delivery path (never share text as a file). */
export function downloadPodFile(file: File): void {
  const url = URL.createObjectURL(file);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = file.name;
  anchor.style.display = "none";
  document.body.appendChild(anchor);
  try {
    anchor.click();
  } finally {
    anchor.remove();
    // Safari can begin reading a blob after the click handler returns.
    // Do not revoke the object URL synchronously.
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }
}

export type PodShareOutcome = "shared" | "downloaded" | "cancelled";

/** Call from a fresh user click after PDF generation is complete. */
export async function sharePodFile(file: File): Promise<PodShareOutcome> {
  const payload: ShareData = { files: [file] };
  if (typeof navigator.share !== "function" || !navigator.canShare?.(payload)) {
    downloadPodFile(file);
    return "downloaded";
  }
  try {
    // File only: sharing accompanying text can result in Save to Files
    // creating a .txt on some share targets instead of the report.
    await navigator.share(payload);
    return "shared";
  } catch (error) {
    if (error && typeof error === "object" && "name" in error && error.name === "AbortError") return "cancelled";
    // The caller keeps the PDF ready and offers a direct download on failure.
    throw error;
  }
}
