/** Vehicle images and the app-wide switches. They keep their own shared screens, inside this frame. */
import { FeatureFlagsCard } from "@/features/platform/FeatureFlagsCard";
import { VehicleImageLibrary } from "@/features/vehicleCatalogue/pages/VehicleImageLibrary";
import { ROLE_CAN, ROLE_TEXT } from "../admin/people";
import { Act, Card, Go } from "../job/parts";
import { Page } from "./parts";

export const PlatformVehicleImages = () => (
  <Page title="Vehicle images" detail="The studio pictures on job cards, matched by make, model, year and colour"><VehicleImageLibrary embedded /></Page>
);

const ROLES = ["driver", "admin", "super_admin"].map((role) => [ROLE_TEXT[role], ROLE_CAN[role]] as const);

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
