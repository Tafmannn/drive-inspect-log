/** The working part of one Driver Pay section: its records and money forms. The phone and desktop screens put their own frame around it. */
import type { Tab } from "./PayNavigation";
import type { Driver, JobCost } from "./workspaceApi";
import { OverviewPanel } from "./components/OverviewPanel";
import { EarningsPanel } from "./components/EarningsPanel";
import { ExpensesPanel } from "./components/ExpensesPanel";
import { SettlementsPanel } from "./components/SettlementsPanel";
import { PaymentHistoryPanel } from "./components/PaymentHistoryPanel";
import { FinanceReportsPanel } from "./components/FinanceReportsPanel";
import { AgreementsPanel } from "./components/AgreementsPanel";
import { AutomationPanel } from "./components/AutomationPanel";
import { FinalSettlementPanel } from "./components/FinalSettlementPanel";
import { ProfitabilityPanel } from "./components/ProfitabilityPanel";
import { FinanceAlertsPanel } from "./components/Batch05Controls";

export interface PaySectionProps {
  tab: Tab; org: string; orgName: string; isSuperAdmin: boolean;
  drivers: Driver[]; jobs?: JobCost[]; range?: { from: string; to: string }; refresh: () => void; setFocus: (focus: boolean) => void;
}

export function PaySection({ tab, org, orgName, isSuperAdmin, drivers, jobs, range, refresh, setFocus }: PaySectionProps) {
  const base = { org, drivers, refresh };
  switch (tab) {
    case "Overview": return jobs ? <OverviewPanel {...base} jobs={jobs}/> : null;
    case "Earnings": return jobs ? <EarningsPanel {...base} jobs={jobs} range={range} isSuperAdmin={isSuperAdmin}/> : null;
    case "Expenses": return <ExpensesPanel {...base}/>;
    case "Settlements": return <SettlementsPanel {...base} isSuperAdmin={isSuperAdmin}/>;
    case "Agreements": return <AgreementsPanel {...base} orgName={orgName} setFocus={setFocus}/>;
    case "Payment History": return <PaymentHistoryPanel {...base}/>;
    case "Profitability": return <ProfitabilityPanel org={org} drivers={drivers}/>;
    case "Final settlement": return <FinalSettlementPanel {...base}/>;
    case "Review inbox": return <><AutomationPanel {...base} isSuperAdmin={isSuperAdmin}/>{isSuperAdmin && <FinanceAlertsPanel org={org} drivers={drivers}/>}</>;
    case "Reports": return <FinanceReportsPanel {...base} isSuperAdmin={isSuperAdmin}/>;
  }
}
