/** Whether a response may be saved as an app file by the service worker. */
export function isUsableAppFile(url: string, response: Response): boolean {
  if (!response.ok) return false;
  const isAsset = new URL(url).pathname.startsWith("/assets/");
  return !(isAsset && (response.headers.get("content-type") ?? "").includes("text/html"));
}
