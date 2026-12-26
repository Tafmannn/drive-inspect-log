/** Which menu item a page belongs to. Some records open outside the Command Center's own addresses. */
import { inAdmin } from "./admin/paths";
import { inPlatform } from "./platform/paths";

const HOME: [start: string, menu: string][] = [
  ["/admin/drivers/", "/control/drivers"],
  ["/invoice/", "/control/invoice-prep"],
];

export function menuPath(pathname: string): string {
  if (/^\/jobs\/[^/]+\/pod$/.test(pathname)) return "/control/pod-review";
  if (pathname.startsWith("/jobs/")) return "/control/jobs/one";
  if (inPlatform(pathname)) return "/control/super-admin";
  if (inAdmin(pathname)) return "/control/admin";
  return HOME.find(([start]) => pathname.startsWith(start))?.[1] ?? pathname;
}
