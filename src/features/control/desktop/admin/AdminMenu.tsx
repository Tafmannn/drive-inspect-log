/** The Admin pages, for the menu or the row along the top. */
import { useLocation } from "react-router-dom";
import { useUserList } from "@/hooks/useUserManagement";
import { SectionMenu, SectionRow, type SectionPage } from "../SectionMenu";
import { ONBOARDING, USERS } from "./paths";
import { useOnboardingRecords } from "./useAdmin";

function usePages(): SectionPage[] {
  const { pathname } = useLocation();
  const people = useUserList();
  const onboarding = useOnboardingRecords();
  return [
    { label: "Users", to: USERS, count: people.data?.filter((u) => !(u.role === "driver" && u.driver_profiles?.[0]?.archived_at)).length, current: pathname.startsWith(USERS) },
    // Only the ones waiting for an admin. The rest are on the page.
    { label: "Driver onboarding", to: ONBOARDING, count: onboarding.data?.filter((r) => r.status === "pending_review").length, current: pathname.startsWith(ONBOARDING) },
  ];
}

export const AdminMenu = () => <SectionMenu label="Admin pages" pages={usePages()} />;
export const AdminRow = () => <SectionRow label="Admin pages" pages={usePages()} />;
