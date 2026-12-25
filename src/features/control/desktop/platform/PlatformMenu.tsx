/** The Super Admin pages, for the menu or the row along the top. */
import { useLocation } from "react-router-dom";
import { SectionMenu, SectionRow, type SectionPage } from "../SectionMenu";
import { useOrgRows, usePeople, useProblems } from "./usePlatform";

function usePages(): SectionPage[] {
  const { pathname } = useLocation();
  const orgs = useOrgRows();
  const people = usePeople();
  const problems = useProblems();
  const pages: [label: string, to: string, at: RegExp, count?: number][] = [
    ["Organisations", "/super-admin/orgs", /^\/super-admin\/orgs/, orgs.data?.length],
    // Only what happened today and may need a person. The rest is on the page.
    ["Problems", "/super-admin/errors", /^\/super-admin\/(errors|attention)/, problems.loaded ? problems.today.filter((p) => p.kind.effect === "open").length : undefined],
    ["Changes", "/super-admin/audit", /^\/super-admin\/audit/],
    ["Users", "/super-admin/users", /^\/super-admin\/users/, people.data?.filter((p) => !p.archived).length],
    ["Job corrections", "/super-admin/jobs", /^\/super-admin\/jobs/],
    ["Vehicle images", "/super-admin/vehicle-images", /^\/super-admin\/vehicle-images/],
    ["Settings", "/super-admin/settings", /^\/super-admin\/settings/],
  ];
  return pages.map(([label, to, at, count]) => ({ label, to, count, current: at.test(pathname) }));
}

export const PlatformMenu = () => <SectionMenu label="Super Admin pages" pages={usePages()} />;
export const PlatformRow = () => <SectionRow label="Super Admin pages" pages={usePages()} />;
