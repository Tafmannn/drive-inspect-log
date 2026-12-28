import { Toaster } from "@/components/ui/toaster";
import { Toaster as Sonner } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ConfirmProvider } from "@/components/ui/confirm-dialog";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { BrowserRouter, Routes, Route, Navigate } from "react-router-dom";
import { ScrollToTop } from "@/components/ScrollToTop";
import { ThemeProvider } from "next-themes";
import { ThemeSync } from "@/hooks/useThemeMode";
import { AuthProvider, useAuth } from "@/context/AuthContext";
import { DevRoleBanner } from "@/components/DevRoleBanner";
import { OfflineBanner } from "@/components/OfflineBanner";
import { UpdatePrompt } from "@/components/UpdatePrompt";

// ── Driver hot path: kept eager so the screens a driver opens on every job
// (dashboard, jobs, a job, the inspection walk-around, uploads, profile,
// expenses) render instantly with no chunk-load flash. Auth screens are here
// too so first paint after a cold open is immediate.
import { Dashboard } from "./pages/Dashboard";
import { JobList } from "./pages/JobList";
import { JobDetail } from "./pages/JobDetail";
import { CompletedJobs } from "./pages/CompletedJobs";
import { PendingJobs } from "./pages/PendingJobs";
import { InspectionFlow } from "./pages/InspectionFlow";
import { ResumeInterruptedInspection } from "./components/ResumeInterruptedInspection";
import { ResumeStaffPage } from "./components/ResumeStaffPage";
import { PendingUploads } from "./pages/PendingUploads";
import { Expenses } from "./pages/Expenses";
import { ExpenseForm } from "./pages/ExpenseForm";
import { Profile } from "./pages/Profile";
import { QrConfirm } from "./pages/QrConfirm";
import { Login } from "./pages/Login";
import { ForgotPassword } from "./pages/ForgotPassword";
import { ResetPassword } from "./pages/ResetPassword";
import { Welcome } from "./pages/Welcome";
import NotFound from "./pages/NotFound";
import DriverDigitalId from "./features/onboarding/pages/DriverDigitalId";
import DriverDigitalIdV2 from "./features/onboarding/pages/DriverDigitalIdV2";

import { AppErrorBoundary } from "./components/AppErrorBoundary";
import { BySize } from "@/features/control/desktop/BySize";
import { AccountStatusGate } from "./components/AccountStatusGate";
import { accountBlocked } from "@/lib/roleModel";
import { DriverGateScreen, type BlockedStatus } from "./components/DriverGateScreen";
import { useDriverGate } from "@/hooks/useDriverGate";
import { lazy, Suspense, useEffect, type ComponentType } from "react";
import { installRetryTriggers, triggerRetry } from "@/lib/retryOrchestrator";
import { installSubmitQueueDrainer, drainSubmitQueue } from "@/lib/submitQueue";
import { installEvidenceDrainTriggers, drainEvidenceQueue } from "@/lib/evidence/queueRuntime";
import { Loader2 } from "lucide-react";
import { ControlRoute } from "@/features/control/guards/ControlRoute";
import { AdminJobsRedirect, LegacyAdminRedirect } from "@/features/control/LegacyAdminRedirects";
import { PortalRoute } from "@/features/portal/components/PortalRoute";

// ── Management surface: admin, super-admin, the Control Center, invoicing,
// onboarding wizards and the PDF-heavy report/generator screens are lazy-
// loaded. A driver never opens these, so their code stays out of the initial
// download; each becomes its own chunk fetched on first visit and cached for
// the session behind the <Suspense> fallback below.
function lazyNamed<T extends Record<string, unknown>>(
  loader: () => Promise<T>,
  name: keyof T,
) {
  return lazy(() => loader().then((m) => ({ default: m[name] as ComponentType })));
}

// Dev-only QA gallery for the damage diagrams (dead code in production builds).
const DamageDiagramGallery = import.meta.env.DEV
  ? lazy(() => import("@/features/damage/pages/DamageDiagramGallery"))
  : null;
const DamageInspectorPreview = import.meta.env.DEV
  ? lazy(() => import("@/features/damage/pages/DamageInspectorPreview"))
  : null;

// Manufacturer badge review. Synthetic data only; dead code in production builds.
const VehicleBadgeGallery = import.meta.env.DEV || import.meta.env.VITE_APP_ENV === "staging"
  ? lazy(() => import("@/features/badge-review/VehicleBadgeGallery"))
  : null;

// Customer portal — its own chunks; drivers and staff never download them.
const PortalLayout = lazyNamed(() => import("@/features/portal/components/PortalLayout"), "PortalLayout");
const PortalJobs = lazy(() => import("@/features/portal/pages/PortalJobs"));
const PortalJobDetail = lazy(() => import("@/features/portal/pages/PortalJobDetail"));
const PortalInvoices = lazy(() => import("@/features/portal/pages/PortalInvoices"));
const PortalInvoiceDetail = lazy(() => import("@/features/portal/pages/PortalInvoiceDetail"));

const JobMasterList = lazyNamed(() => import("./pages/JobMasterList"), "JobMasterList");
const AddDamage = lazyNamed(() => import("./pages/AddDamage"), "AddDamage");
const JobForm = lazyNamed(() => import("./pages/JobForm"), "JobForm");
const PodReport = lazyNamed(() => import("./pages/PodReport"), "PodReport");
const AdminDashboard = lazyNamed(() => import("./pages/AdminDashboard"), "AdminDashboard");
const Timesheets = lazyNamed(() => import("./pages/Timesheets"), "Timesheets");
const AdminUsers = lazyNamed(() => import("./pages/AdminUsers"), "AdminUsers");
const AdminOnboarding = lazyNamed(() => import("./pages/AdminOnboarding"), "AdminOnboarding");
const SuperAdminDashboard = lazyNamed(() => import("./pages/SuperAdminDashboard"), "SuperAdminDashboard");
const SuperAdminOrgs = lazyNamed(() => import("./pages/SuperAdminPages"), "SuperAdminOrgs");
const SuperAdminUsers = lazyNamed(() => import("./pages/SuperAdminPages"), "SuperAdminUsers");
const SuperAdminJobs = lazyNamed(() => import("./pages/SuperAdminPages"), "SuperAdminJobs");
const SuperAdminJobCorrections = lazyNamed(() => import("./pages/SuperAdminPages"), "SuperAdminJobCorrections");
const SuperAdminAudit = lazyNamed(() => import("./pages/SuperAdminPages"), "SuperAdminAudit");
const SuperAdminErrors = lazyNamed(() => import("./pages/SuperAdminPages"), "SuperAdminErrors");
const SuperAdminAttention = lazyNamed(() => import("./pages/SuperAdminPages"), "SuperAdminAttention");
const SuperAdminSettings = lazyNamed(() => import("./pages/SuperAdminPages"), "SuperAdminSettings");
const VehicleImageLibrary = lazyNamed(() => import("@/features/vehicleCatalogue/pages/VehicleImageLibrary"), "VehicleImageLibrary");
const InvoiceGenerator = lazyNamed(() => import("./pages/InvoiceGenerator"), "InvoiceGenerator");
const DriverOnboardingWizard = lazy(() => import("./features/onboarding/pages/DriverOnboardingWizard"));
const ClientOnboardingWizard = lazy(() => import("./features/onboarding/pages/ClientOnboardingWizard"));
const OrganisationOnboardingWizard = lazy(() => import("./features/onboarding/pages/OrganisationOnboardingWizard"));
const DriverProfileDetail = lazy(() => import("./features/onboarding/pages/DriverProfileDetail"));
const ClientProfileDetail = lazy(() => import("./features/onboarding/pages/ClientProfileDetail"));
const OrganisationProfileDetail = lazy(() => import("./features/onboarding/pages/OrganisationProfileDetail"));
const ControlLayout = lazyNamed(() => import("@/features/control/layouts/ControlLayout"), "ControlLayout");
const ControlOverview = lazyNamed(() => import("@/features/control/pages/ControlOverview"), "ControlOverview");
const ControlJobs = lazyNamed(() => import("@/features/control/pages/ControlJobs"), "ControlJobs");
const ControlDrivers = lazyNamed(() => import("@/features/control/pages/ControlDrivers"), "ControlDrivers");
const ControlCompliance = lazyNamed(() => import("@/features/control/pages/ControlCompliance"), "ControlCompliance");
const ControlPodReview = lazyNamed(() => import("@/features/control/pages/ControlPodReview"), "ControlPodReview");
const ControlFinance = lazyNamed(() => import("@/features/control/pages/ControlFinance"), "ControlFinance");
const DriverPayRoute = lazyNamed(() => import("@/features/driver-pay/DriverPayRoute"), "DriverPayRoute");
const ControlProfitability = lazyNamed(() => import("@/features/control/pages/ControlProfitability"), "ControlProfitability");
const ControlClients = lazyNamed(() => import("@/features/control/pages/ControlClients"), "ControlClients");
const InvoicePrepScreen = lazyNamed(() => import("@/features/invoicing/pages/InvoicePrepScreen"), "InvoicePrepScreen");
const LinkJobsToClients = lazy(() => import("@/features/clients/pages/LinkJobsToClients"));
const ControlAdmin = lazyNamed(() => import("@/features/control/pages/ControlAdmin"), "ControlAdmin");
const ControlSuperAdmin = lazyNamed(() => import("@/features/control/pages/ControlSuperAdmin"), "ControlSuperAdmin");
const PlatformLayout = lazyNamed(() => import("@/features/control/desktop/platform/PlatformLayout"), "PlatformLayout");
const adminArea = () => import("@/features/control/desktop/admin");
const AdminHome = lazyNamed(adminArea, "AdminHome");
const DesktopOnboarding = lazyNamed(adminArea, "DesktopOnboarding");
const checksArea = () => import("@/features/control/desktop/checks");
const DesktopPodReview = lazyNamed(checksArea, "PodReview");
const DesktopCompliance = lazyNamed(checksArea, "Compliance");
const moneyArea = () => import("@/features/control/desktop/money");
const DesktopFinance = lazyNamed(moneyArea, "Finance");
const DesktopProfitability = lazyNamed(moneyArea, "Profitability");
const DesktopExports = lazyNamed(() => import("@/features/control/desktop/exports"), "Exports");
const AdminDeskLayout = lazyNamed(() => import("@/features/control/desktop/platform/PlatformLayout"), "AdminDeskLayout");
const DesktopJobRecords = lazyNamed(() => import("@/features/control/desktop/jobs/JobRecords"), "JobRecords");
const PodDesk = lazyNamed(() => import("@/features/control/desktop/pod"), "PodDesk");
const WorkDays = lazyNamed(adminArea, "WorkDays");
const Booking = lazyNamed(() => import("@/features/control/desktop/booking"), "Booking");
const payArea = () => import("@/features/control/desktop/pay");
const DriverPayDesk = lazyNamed(payArea, "DriverPayDesk");
const invoicesArea = () => import("@/features/control/desktop/invoices");
const DesktopInvoices = lazyNamed(invoicesArea, "InvoiceDesk");
const DesktopNewInvoice = lazyNamed(invoicesArea, "NewInvoice");
const clientsArea = () => import("@/features/control/desktop/clients");
const DesktopClients = lazyNamed(clientsArea, "ClientList");
const DesktopClient = lazyNamed(clientsArea, "ClientPage");
const DesktopClientSetUp = lazyNamed(clientsArea, "ClientSetUp");
const DesktopLinkJobs = lazyNamed(clientsArea, "LinkJobs");
const driversArea = () => import("@/features/control/desktop/drivers");
const DriverList = lazyNamed(driversArea, "DriverList");
const DriverPage = lazyNamed(driversArea, "DriverPage");
const DriverSetUp = lazyNamed(driversArea, "DriverSetUp");
const platform = () => import("@/features/control/desktop/platform");
const PlatformOverview = lazyNamed(platform, "PlatformOverview");
const PlatformOrgSetUp = lazyNamed(platform, "PlatformOrgSetUp");
const PlatformOrganisations = lazyNamed(platform, "PlatformOrganisations");
const PlatformOrganisation = lazyNamed(platform, "PlatformOrganisation");
const PlatformUsers = lazyNamed(platform, "PlatformUsers");
const PlatformCorrections = lazyNamed(platform, "PlatformCorrections");
const PlatformChanges = lazyNamed(platform, "PlatformChanges");
const PlatformProblems = lazyNamed(platform, "PlatformProblems");
const PlatformAlerts = lazyNamed(platform, "PlatformAlerts");
const PlatformSettings = lazyNamed(platform, "PlatformSettings");
const PlatformVehicleImages = lazyNamed(platform, "PlatformVehicleImages");
const ExportsPage = lazyNamed(() => import("@/features/exports/pages/ExportsPage"), "ExportsPage");

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 2,
    },
  },
});

export function BackgroundUploader() {
  const { authLoading, user } = useAuth();

  useEffect(() => {
    if (authLoading || !user || user.accountStatus !== "active" || user.roles.includes("CLIENT")) return;
    let stopped = false;
    let running = false;
    const report = async () => {
      if (running || stopped || document.hidden || !navigator.onLine) return;
      running = true;
      try {
        const { reportQueues } = await import("@/features/health/report");
        if (!stopped) await reportQueues(user.id);
      } catch {
        // A missing report expires. Never show an unavailable queue as empty.
      } finally {
        running = false;
      }
    };
    const first = window.setTimeout(report, 15_000 + Math.random() * 30_000);
    const interval = window.setInterval(report, 300_000);
    window.addEventListener("online", report);
    return () => {
      stopped = true;
      window.clearTimeout(first);
      window.clearInterval(interval);
      window.removeEventListener("online", report);
    };
  }, [authLoading, user]);

  // Retry on auth-ready (initial app boot + later sign-ins).
  // Drain queued offline submissions FIRST so their photos get
  // promoted before the photo-upload worker picks anything up.
  useEffect(() => {
    // Portal (CLIENT) users never capture evidence — nothing to drain.
    if (authLoading || !user || user.roles.includes("CLIENT")) return;
    // Sent without a valid sign-in, saved inspections would be refused and set aside as failed.
    if (user.accountStatus === "unconfirmed") return;
    void drainSubmitQueue().finally(() => {
      void triggerRetry("auth_ready");
      // Evidence v2 uploads (capture-time queue) — independent of the legacy
      // photo worker; drains regardless of the capture feature flag so a flag
      // flip never strands queued evidence.
      void drainEvidenceQueue();
    });
  }, [authLoading, user]);

  // Install global online/visibility/focus triggers exactly once per
  // app lifetime so a returning driver auto-flushes their queue.
  useEffect(() => {
    const cleanupRetry = installRetryTriggers();
    const cleanupSubmit = installSubmitQueueDrainer();
    const cleanupEvidence = installEvidenceDrainTriggers();
    return () => {
      cleanupRetry();
      cleanupSubmit();
      cleanupEvidence();
    };
  }, []);

  return null;
}

/* ── Protected route wrapper ── */

// Default off: the legacy ID remains live until credential migrations and tests pass.
const DigitalIdPage = import.meta.env.VITE_DIGITAL_ID_V2_ENABLED === "true" ? DriverDigitalIdV2 : DriverDigitalId;
const DesktopDriverId = lazyNamed(driversArea, import.meta.env.VITE_DIGITAL_ID_V2_ENABLED === "true" ? "DriverId" : "BasicDriverId");

export function ProtectedRoute({ children }: { children: React.ReactNode }) {
  const { authEnabled, authLoading, user } = useAuth();

  if (!authEnabled) return <>{children}</>;

  if (authLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  if (!user) return <Navigate to="/login" replace />;

  // Block suspended, pending_activation and not-yet-confirmed users
  if (accountBlocked(user)) {
    return <AccountStatusGate user={user} />;
  }

  // Customer-portal logins never see the driver/admin app.
  if (user.roles.includes("CLIENT")) return <Navigate to="/portal" replace />;

  return <DriverOnboardingGate>{children}</DriverOnboardingGate>;
}

/**
 * WORKFLOW-002: useDriverGate() (blocks drivers whose onboarding is
 * no_profile/onboarding/rejected) was previously enforced only by Dashboard
 * rendering <DriverGateScreen> at "/" — every other protected route
 * (JobDetail, InspectionFlow, PodReport, PendingUploads, ExpenseForm, ...)
 * never checked it, so a not-yet-approved or rejected driver could still
 * reach a job directly (e.g. via browser history) and complete a real
 * inspection. Centralising the check in ProtectedRoute closes every route at
 * once. This is a no-op for admins/superadmins: useDriverGate()'s query is
 * gated on `isDriverOnly`, so it never even fires for non-driver roles.
 */
function DriverOnboardingGate({ children }: { children: React.ReactNode }) {
  const gate = useDriverGate();

  if (gate.isDriverOnly && gate.status === "loading") {
    return (
      <div className="min-h-screen flex items-center justify-center bg-background">
        <Loader2 className="w-8 h-8 animate-spin text-primary" />
      </div>
    );
  }

  if (gate.isDriverOnly && gate.status !== "active") {
    return <DriverGateScreen gateStatus={gate.status as BlockedStatus} onRetry={gate.recheck} checking={gate.checking} />;
  }

  return <>{children}</>;
}

/* ── Admin-only route guard ── */

/* ── Suspense fallback for lazily-loaded route chunks ── */

function PageLoader() {
  return (
    <div className="min-h-screen flex items-center justify-center bg-background">
      <Loader2 className="w-8 h-8 animate-spin text-primary" />
    </div>
  );
}

function AdminRoute({ children }: { children: React.ReactNode }) {
  const { isAdmin } = useAuth();
  if (!isAdmin) return <Navigate to="/" replace />;
  return <>{children}</>;
}

/* ── Super-admin-only route guard ── */

function SuperAdminRoute({ children }: { children: React.ReactNode }) {
  const { isSuperAdmin, isAdmin } = useAuth();
  if (!isSuperAdmin) {
    return <Navigate to={isAdmin ? "/admin" : "/"} replace />;
  }
  return <>{children}</>;
}

/* ── Dev override roles ──
 * These query-param backdoors (?admin=1, ?super=1) are ONLY honoured
 * in development mode (import.meta.env.DEV). In production builds,
 * Vite statically replaces DEV with false and the branch is dead-code
 * eliminated, so the backdoors cannot be exploited.
 */

function getDevOverrideRoles(): import("@/context/AuthContext").AppRole[] {
  // Guard: never honour URL overrides in production
  if (!import.meta.env.DEV) return ["DRIVER"];
  if (typeof window === "undefined") return ["DRIVER"];
  const params = new URLSearchParams(window.location.search);
  if (params.get("super") === "1") return ["SUPERADMIN", "ADMIN", "DRIVER"];
  if (params.get("admin") === "1") return ["ADMIN", "DRIVER"];
  return ["DRIVER"];
}

/* ── App ── */

const App = () => {
  const overrideRoles = getDevOverrideRoles();

  // ThemeSync decides light or dark (the user's choice, else the phone's
  // setting); next-themes only applies it.
  return (
    <ThemeProvider attribute="class" defaultTheme="light" enableSystem enableColorScheme={false} disableTransitionOnChange>
    <ThemeSync />
    <QueryClientProvider client={queryClient}>
      <TooltipProvider>
        <Toaster />
        <Sonner />
        <AppErrorBoundary>
          <ConfirmProvider>
          <AuthProvider overrideRoles={overrideRoles}>
            <BackgroundUploader />
            <DevRoleBanner />
            <BrowserRouter>
              <ScrollToTop />
              <ResumeInterruptedInspection />
              <ResumeStaffPage />
              <OfflineBanner />
              <UpdatePrompt />
              <Suspense fallback={<PageLoader />}>
              <Routes>
                {/* ── Public routes ── */}
                <Route path="/login" element={<Login />} />
                {DamageDiagramGallery && (
                  <Route path="/dev/damage-diagrams" element={<DamageDiagramGallery />} />
                )}
                {DamageInspectorPreview && (
                  <Route path="/dev/damage-inspector" element={<DamageInspectorPreview />} />
                )}
                {VehicleBadgeGallery && (
                  <Route path="/dev/vehicle-badges" element={<VehicleBadgeGallery />} />
                )}
                <Route path="/index" element={<Navigate to="/" replace />} />
                <Route path="/forgot-password" element={<ForgotPassword />} />
                <Route path="/reset-password" element={<ResetPassword />} />
                <Route path="/welcome" element={<Welcome />} />

                {/* ── Customer portal ── */}
                <Route path="/portal" element={<PortalRoute><PortalLayout /></PortalRoute>}>
                  <Route index element={<PortalJobs />} />
                  {/* Absolute child paths (valid under the /portal parent) so the
                      route-integrity test, which treats relative paths as
                      /control children, can see them. */}
                  <Route path="/portal/jobs/:jobId" element={<PortalJobDetail />} />
                  <Route path="/portal/invoices" element={<PortalInvoices />} />
                  <Route path="/portal/invoices/:invoiceId" element={<PortalInvoiceDetail />} />
                </Route>
                <Route path="/confirm" element={<QrConfirm />} />

                {/* ── Protected routes (flat) ── */}
                <Route path="/" element={<ProtectedRoute><Dashboard /></ProtectedRoute>} />
                <Route path="/jobs" element={<ProtectedRoute><JobList /></ProtectedRoute>} />
                <Route element={<ProtectedRoute><AdminRoute><PlatformLayout /></AdminRoute></ProtectedRoute>}>
                  <Route path="/jobs/master" element={<BySize touch={<JobMasterList />} desktop={<DesktopJobRecords />} />} />
                  <Route path="/jobs/new" element={<BySize touch={<JobForm />} desktop={<Booking />} />} />
                  <Route path="/jobs/:jobId/edit" element={<BySize touch={<JobForm />} desktop={<Booking />} />} />
                </Route>
                <Route path="/jobs/completed" element={<ProtectedRoute><CompletedJobs /></ProtectedRoute>} />
                <Route path="/jobs/pending" element={<ProtectedRoute><PendingJobs /></ProtectedRoute>} />
                <Route path="/jobs/:jobId" element={<ProtectedRoute><JobDetail /></ProtectedRoute>} />
                <Route path="/jobs/:jobId/damage/:stage" element={<ProtectedRoute><AdminRoute><AddDamage /></AdminRoute></ProtectedRoute>} />
                <Route element={<ProtectedRoute><AdminDeskLayout /></ProtectedRoute>}>
                  <Route path="/jobs/:jobId/pod" element={<BySize touch={<PodReport />} desktop={<PodDesk />} />} />
                </Route>
                <Route path="/inspection/:jobId/:inspectionType" element={<ProtectedRoute><InspectionFlow /></ProtectedRoute>} />
                <Route path="/pending-uploads" element={<ProtectedRoute><PendingUploads /></ProtectedRoute>} />
                <Route path="/profile" element={<ProtectedRoute><Profile /></ProtectedRoute>} />
                <Route path="/profile/id" element={<ProtectedRoute><DigitalIdPage /></ProtectedRoute>} />
                <Route path="/expenses" element={<ProtectedRoute><Expenses /></ProtectedRoute>} />
                <Route path="/expenses/new" element={<ProtectedRoute><ExpenseForm /></ProtectedRoute>} />
                <Route path="/expenses/:expenseId/edit" element={<ProtectedRoute><ExpenseForm /></ProtectedRoute>} />

                {/* ── Admin-only routes ── */}
                {/* From 1024px up, Admin is one page in the Command Center. Smaller screens keep their own. */}
                <Route path="/admin" element={<ProtectedRoute><AdminRoute><BySize touch={<AdminDashboard />} desktop={<Navigate to="/control/admin" replace />} /></AdminRoute></ProtectedRoute>} />
                {/* Merged into /control (works on every screen size); old links redirect. */}
                <Route path="/admin/jobs" element={<AdminJobsRedirect />} />
                {/* /admin/sync-errors removed — Google Sheets sync retired */}
                <Route path="/admin/users" element={<ProtectedRoute><AdminRoute><BySize touch={<AdminUsers />} desktop={<Navigate to="/control/admin" replace />} /></AdminRoute></ProtectedRoute>} />
                <Route path="/admin/drivers" element={<LegacyAdminRedirect area="drivers" />} />
                <Route path="/admin/pod-review" element={<LegacyAdminRedirect area="pod-review" />} />
                <Route path="/admin/finance" element={<LegacyAdminRedirect area="finance" />} />
                <Route element={<ProtectedRoute><AdminRoute><PlatformLayout /></AdminRoute></ProtectedRoute>}>
                  <Route path="/admin/onboarding" element={<BySize touch={<AdminOnboarding />} desktop={<DesktopOnboarding />} />} />
                  <Route path="/admin/drivers/:userId" element={<BySize touch={<DriverProfileDetail />} desktop={<DriverPage />} />} />
                  <Route path="/admin/timesheets" element={<BySize touch={<Timesheets />} desktop={<WorkDays />} />} />
                  <Route path="/admin/drivers/:userId/complete" element={<BySize touch={<DriverOnboardingWizard />} desktop={<DriverSetUp />} />} />
                  <Route path="/admin/drivers/:userId/id" element={<BySize touch={<DigitalIdPage />} desktop={<DesktopDriverId />} />} />
                </Route>
                {/* The guided client onboarding wizard keeps a full-screen flow;
                    the client profile itself lives within the Command Center. */}
                <Route element={<ProtectedRoute><AdminRoute><PlatformLayout /></AdminRoute></ProtectedRoute>}>
                  <Route path="/control/clients/:clientId/complete" element={<BySize touch={<ClientOnboardingWizard />} desktop={<DesktopClientSetUp />} />} />
                </Route>

                {/* ── Super-admin-only routes: one guard for all of them. Each has a touch and a desktop design. ── */}
                <Route element={<ProtectedRoute><SuperAdminRoute><PlatformLayout /></SuperAdminRoute></ProtectedRoute>}>
                  <Route path="/super-admin" element={<BySize touch={<SuperAdminDashboard />} desktop={<PlatformOverview />} />} />
                  <Route path="/super-admin/orgs" element={<BySize touch={<SuperAdminOrgs />} desktop={<PlatformOrganisations />} />} />
                  <Route path="/super-admin/orgs/:orgId/complete" element={<BySize touch={<OrganisationOnboardingWizard />} desktop={<PlatformOrgSetUp />} />} />
                  <Route path="/super-admin/orgs/:orgId" element={<BySize touch={<OrganisationProfileDetail />} desktop={<PlatformOrganisation />} />} />
                  <Route path="/super-admin/users" element={<BySize touch={<SuperAdminUsers />} desktop={<PlatformUsers />} />} />
                  <Route path="/super-admin/jobs" element={<BySize touch={<SuperAdminJobs />} desktop={<PlatformCorrections />} />} />
                  <Route path="/super-admin/jobs/:jobId/corrections" element={<BySize touch={<SuperAdminJobCorrections />} desktop={<PlatformCorrections />} />} />
                  <Route path="/super-admin/audit" element={<BySize touch={<SuperAdminAudit />} desktop={<PlatformChanges />} />} />
                  <Route path="/super-admin/errors" element={<BySize touch={<SuperAdminErrors />} desktop={<PlatformProblems />} />} />
                  <Route path="/super-admin/attention" element={<BySize touch={<SuperAdminAttention />} desktop={<PlatformAlerts />} />} />
                  <Route path="/super-admin/settings" element={<BySize touch={<SuperAdminSettings />} desktop={<PlatformSettings />} />} />
                  <Route path="/super-admin/vehicle-images" element={<BySize touch={<VehicleImageLibrary />} desktop={<PlatformVehicleImages />} />} />
                </Route>
                <Route element={<ProtectedRoute><AdminRoute><PlatformLayout /></AdminRoute></ProtectedRoute>}>
                  <Route path="/invoice/new" element={<BySize touch={<InvoiceGenerator />} desktop={<DesktopNewInvoice />} />} />
                  <Route path="/invoice/new/:jobId" element={<BySize touch={<InvoiceGenerator />} desktop={<DesktopNewInvoice />} />} />
                </Route>

                {/* ── Command Center (desktop-first) ── */}
                <Route
                  path="/control"
                  element={
                    <ControlRoute>
                      <ControlLayout />
                    </ControlRoute>
                  }
                >
                  <Route index element={<ControlOverview />} />
                  <Route path="jobs" element={<ControlJobs />} />
                  <Route path="pod-review" element={<BySize touch={<ControlPodReview />} desktop={<DesktopPodReview />} />} />
                  <Route path="drivers" element={<BySize touch={<ControlDrivers />} desktop={<DriverList />} />} />
                  <Route path="compliance" element={<BySize touch={<ControlCompliance />} desktop={<DesktopCompliance />} />} />
                  <Route path="finance" element={<BySize touch={<ControlFinance />} desktop={<DesktopFinance />} />} />
                  <Route path="driver-pay" element={<BySize touch={<DriverPayRoute />} desktop={<DriverPayDesk />} />} />
                  <Route path="profitability" element={<BySize touch={<ControlProfitability />} desktop={<DesktopProfitability />} />} />
                  <Route path="clients" element={<BySize touch={<ControlClients />} desktop={<DesktopClients />} />} />
                  <Route path="clients/link-jobs" element={<BySize touch={<LinkJobsToClients />} desktop={<DesktopLinkJobs />} />} />
                  <Route path="clients/:clientId" element={<BySize touch={<ClientProfileDetail />} desktop={<DesktopClient />} />} />
                  <Route path="invoice-prep" element={<BySize touch={<InvoicePrepScreen />} desktop={<DesktopInvoices />} />} />
                  <Route path="admin" element={<BySize touch={<ControlAdmin />} desktop={<AdminHome />} />} />
                  <Route path="exports" element={<BySize touch={<ExportsPage />} desktop={<DesktopExports />} />} />
                  <Route
                    path="super-admin"
                    element={
                      <ControlRoute requiredRole="SUPERADMIN">
                        <BySize touch={<ControlSuperAdmin />} desktop={<PlatformOverview />} />
                      </ControlRoute>
                    }
                  />
                </Route>

                {/* ── Catch-all ── */}
                <Route path="*" element={<NotFound />} />
              </Routes>
              </Suspense>
            </BrowserRouter>
          </AuthProvider>
          </ConfirmProvider>
        </AppErrorBoundary>
      </TooltipProvider>
    </QueryClientProvider>
    </ThemeProvider>
  );
};

export default App;
