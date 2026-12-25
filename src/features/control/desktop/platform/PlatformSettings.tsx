/** Users, vehicle images and the app-wide switches. They keep their own shared screens, inside this frame. */
import { ArrowLeft } from "lucide-react";
import { FeatureFlagsCard } from "@/features/platform/FeatureFlagsCard";
import { UserManagementPanel } from "@/features/users/components/UserManagementPanel";
import { VehicleImageLibrary } from "@/features/vehicleCatalogue/pages/VehicleImageLibrary";
import { Act, Card, Go } from "../job/parts";
import { Page } from "./parts";
import { useCreateShortcut } from "./useCreateShortcut";

export function PlatformUsers() {
  const initialCreate = useCreateShortcut();
  return (
    <UserManagementPanel
      initialCreate={initialCreate}
      wrap={(content) => <div className="px-6 pb-8"><div className="max-w-[1080px] rounded-[14px] border bg-card p-[18px]">{content}</div></div>}
      renderHeader={({ selectedUserId, backToList }) => (
        <Page title="Users" detail="Everyone who can sign in: drivers, admins and super admins, across every organisation" tools={selectedUserId && <Act onClick={backToList}><ArrowLeft aria-hidden className="h-3.5 w-3.5" />Back to all users</Act>} />
      )}
    />
  );
}

export const PlatformVehicleImages = () => (
  <Page title="Vehicle images" detail="The studio pictures on job cards, matched by make, model, year and colour"><VehicleImageLibrary embedded /></Page>
);

const ROLES = [
  ["Driver", "Sees and works on the jobs given to them."],
  ["Admin", "Runs their own organisation: its jobs, drivers, customers and invoices."],
  ["Super admin", "Sees every organisation, and can change access, settings and job statuses."],
] as const;

export const PlatformSettings = () => (
  <Page title="Settings" detail="These apply to every organisation">
    <div className="grid max-w-[1080px] items-start gap-4 min-[1240px]:grid-cols-[minmax(0,3fr)_minmax(0,2fr)]">
      <FeatureFlagsCard />
      <div className="space-y-4">
        <Card title="Who can do what">
          <dl className="space-y-2.5 text-[13px] leading-[18px]">{ROLES.map(([role, can]) => <div key={role}><dt className="font-semibold">{role}</dt><dd className="text-muted-foreground">{can}</dd></div>)}</dl>
          <p className="mb-3 mt-3 text-[13px] leading-[18px] text-muted-foreground">People only ever see their own organisation. Super admins are the exception.</p>
          <Go to="/super-admin/users">Manage users</Go>
        </Card>
        <Card title="Vehicle images">
          <p className="mb-3 text-[13px] leading-[18px] text-muted-foreground">The studio pictures shown on job cards.</p>
          <Go to="/super-admin/vehicle-images">Manage vehicle images</Go>
        </Card>
      </div>
    </div>
  </Page>
);
