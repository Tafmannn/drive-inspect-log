import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { formatGbp } from "@/lib/formatDisplay";
import { AppHeader } from "@/components/AppHeader";
import { BottomNav } from "@/components/BottomNav";
import { ThemeToggle } from "@/components/ThemeToggle";
import { PushOptIn } from "@/components/PushOptIn";
import { InstallPrompt } from "@/components/InstallPrompt";
import { DriverProfileForm } from "@/components/DriverProfileForm";
import { ProfilePhotoUpload } from "@/features/users/components/ProfilePhotoUpload";
import { useAuth } from "@/context/AuthContext";
import { useDriverGate } from "@/hooks/useDriverGate";
import { useOwnProfilePhotoPath } from "@/hooks/useProfilePhoto";
import { useDashboardCounts } from "@/hooks/useJobs";
import { supabase } from "@/integrations/supabase/client";
import { getOrgId } from "@/lib/orgHelper";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
import { KpiPill } from "@/components/KpiPill";
import {
  BarChart3,
  BadgeCheck,
  ChevronRight,
  Clock,
  LogOut,
  ReceiptPoundSterling as Receipt,
  Shield,
  Truck,
  Upload,
} from "lucide-react";

type ProfileLink = { icon: typeof Truck; label: string; path: string };

/** A settings-style group: one card, rows separated by hairlines. */
function LinkGroup({ title, links, onOpen }: { title?: string; links: ProfileLink[]; onOpen: (path: string) => void }) {
  return (
    <section className="space-y-2" aria-label={title}>
      {title && <h2 className="px-1 text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">{title}</h2>}
      <Card className="overflow-hidden rounded-2xl">
        <ul className="divide-y divide-border">
          {links.map(({ icon: Icon, label, path }) => (
            <li key={path}>
              <button
                type="button"
                onClick={() => onOpen(path)}
                className="flex min-h-[56px] w-full items-center gap-3 px-4 text-left transition-colors hover:bg-muted/50 active:bg-muted focus:outline-none focus-visible:bg-muted"
              >
                <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary/10 text-primary">
                  <Icon className="h-[18px] w-[18px]" aria-hidden />
                </span>
                <span className="flex-1 text-[15px] font-medium">{label}</span>
                <ChevronRight className="h-4 w-4 text-muted-foreground" aria-hidden />
              </button>
            </li>
          ))}
        </ul>
      </Card>
    </section>
  );
}

export const Profile = () => {
  const navigate = useNavigate();
  const { user, isAdmin, isSuperAdmin, logout } = useAuth();
  const gate = useDriverGate();

  const [jobCount, setJobCount] = useState<number | null>(null);
  const [expenseTotal, setExpenseTotal] = useState<string | null>(null);
  const [orgId, setOrgId] = useState("a0000000-0000-0000-0000-000000000001");
  const { data: ownPhotoPath } = useOwnProfilePhotoPath();

  const isDriverOnly = gate.isDriverOnly;
  // Driver's own workload for the stat row (admins keep the org totals below).
  const { data: driverCounts, isLoading: driverCountsLoading } = useDashboardCounts(
    isDriverOnly ? gate.driverProfileId : undefined,
  );

  useEffect(() => {
    const loadOrgId = async () => {
      try {
        // Authoritative source (app_metadata / user_profiles), not the
        // self-writable user_metadata this previously read first.
        const id = await getOrgId();
        if (id) setOrgId(id);
      } catch { /* keep fallback */ }
    };

    const loadJobCount = async () => {
      try {
        const { count, error } = await supabase
          .from("jobs")
          .select("id", { count: "exact", head: true })
          .eq("is_hidden", false);
        setJobCount(error ? null : count ?? 0);
      } catch { setJobCount(null); }
    };

    const loadExpenseTotal = async () => {
      try {
        const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString();
        const { data, error } = await supabase
          .from("expenses")
          .select("amount")
          .eq("is_hidden", false)
          .gte("date", monthStart);
        if (error) throw error;
        if (data) {
          const total = data.reduce((sum, expense) => sum + (expense.amount ?? 0), 0);
          setExpenseTotal(formatGbp(total));
        } else {
          setExpenseTotal("£0.00");
        }
      } catch { setExpenseTotal(null); }
    };

    void loadOrgId();
    // Only load global stats for admins
    if (!isDriverOnly) {
      void loadJobCount();
      void loadExpenseTotal();
    }
  }, [isDriverOnly]);

  const roleLabels: string[] = [];
  if (isSuperAdmin) roleLabels.push("Super Admin");
  else if (isAdmin) roleLabels.push("Admin");
  if (user?.roles?.includes("DRIVER")) roleLabels.push("Driver");

  const adminLinks = [
    { icon: BarChart3, label: "Admin Dashboard", path: "/admin", visible: isAdmin || isSuperAdmin },
    { icon: Shield, label: "Super Admin Control Centre", path: "/super-admin", visible: isSuperAdmin },
  ].filter((link) => link.visible);

  return (
    <div className="min-h-screen bg-background pb-24">
      <AppHeader title="My Profile" />

      <div className="px-4 py-6 space-y-6 max-w-lg lg:max-w-3xl mx-auto page-enter">
        <div className="flex flex-col items-center gap-2">
          {user?.id && (
            <ProfilePhotoUpload
              layout="hero"
              userId={user.id}
              orgId={orgId}
              currentPath={ownPhotoPath ?? null}
              displayName={user.name || "Unknown user"}
            />
          )}
          <p className="mt-1 text-xl font-semibold tracking-[-0.01em]">{user?.name || "Unknown user"}</p>
          {!isDriverOnly && user?.email && <p className="max-w-full truncate text-sm text-muted-foreground">{user.email}</p>}
          <div className="mt-1 flex flex-wrap justify-center gap-1.5">
            {roleLabels.map((role) => (
              <span
                key={role}
                className={
                  role === "Driver"
                    ? "inline-flex items-center rounded-full bg-muted px-2.5 py-0.5 text-xs font-medium text-foreground/80"
                    : "inline-flex items-center gap-1 rounded-full bg-primary/10 px-2.5 py-0.5 text-xs font-semibold text-primary"
                }
              >
                {role !== "Driver" && <Shield className="h-3 w-3" aria-hidden />}
                {role}
              </span>
            ))}
          </div>
        </div>

        {isDriverOnly && (
          <Button className="w-full min-h-12 gap-2" onClick={() => navigate("/profile/id")}>
            <BadgeCheck className="h-5 w-5" />Show Digital ID
          </Button>
        )}

        {/* Stats — driver: own workload (tappable); admin: org totals */}
        {isDriverOnly ? (
          <div className="grid grid-cols-3 gap-2">
            <KpiPill
              label="Active"
              value={driverCounts?.myJobs ?? null}
              icon={Truck}
              loading={driverCountsLoading}
              onClick={() => navigate("/jobs")}
            />
            <KpiPill
              label="Done 14d"
              value={driverCounts?.completedLast14Days ?? null}
              icon={Clock}
              loading={driverCountsLoading}
              onClick={() => navigate("/jobs/completed")}
            />
            <KpiPill
              label="Uploads"
              value={driverCounts?.pendingUploads ?? null}
              icon={Upload}
              variant={(driverCounts?.pendingUploads ?? 0) > 0 ? "warning" : "default"}
              loading={driverCountsLoading}
              onClick={() => navigate("/pending-uploads")}
            />
          </div>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {[
              { icon: Truck, value: jobCount == null ? "–" : String(jobCount), label: "Total Jobs" },
              { icon: Receipt, value: expenseTotal ?? "–", label: "Expenses This Month" },
            ].map(({ icon: Icon, value, label }) => (
              <Card key={label} className="rounded-2xl">
                <CardContent className="flex flex-col gap-2 p-4">
                  <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-primary/10 text-primary">
                    <Icon className="h-4 w-4" aria-hidden />
                  </span>
                  <p className="text-2xl font-semibold leading-none tabular-nums">{value}</p>
                  <p className="text-xs text-muted-foreground">{label}</p>
                </CardContent>
              </Card>
            ))}
          </div>
        )}

        {/* Quick links — Expenses for everyone; Pending Uploads is admin-only
            (drivers already have it in the bottom nav and the stat row). */}
        <LinkGroup
          links={[
            { icon: Receipt, label: "Expenses", path: "/expenses" },
            ...(!isDriverOnly ? [{ icon: Upload, label: "Pending Uploads", path: "/pending-uploads" }] : []),
          ]}
          onOpen={navigate}
        />

        {adminLinks.length > 0 && <LinkGroup title="Administration" links={adminLinks} onOpen={navigate} />}

        {/* Do not mount the personnel record on the driver screen. */}
        {!isDriverOnly && (isAdmin || isSuperAdmin) && user?.roles?.includes("DRIVER") && user?.id && (
          <>
            <LinkGroup title="Driver" links={[{ icon: BadgeCheck, label: "Digital ID", path: "/profile/id" }]} onOpen={navigate} />
            <DriverProfileForm userId={user.id} orgId={orgId} />
          </>
        )}

        <Separator />

        <ThemeToggle />

        <PushOptIn />

        <InstallPrompt />

        <Button
          variant="destructive"
          className="w-full min-h-[48px]"
          onClick={async () => {
            await logout();
            // replace: true — after logout the session is gone, so back
            // shouldn't be able to return to an authenticated page.
            navigate("/login", { replace: true });
          }}
        >
          <LogOut className="w-4 h-4 mr-2" /> Sign Out
        </Button>
      </div>

      <BottomNav />
    </div>
  );
};

export default Profile;
