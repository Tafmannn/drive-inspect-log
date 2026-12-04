import { useId } from "react";
import { History, AlertTriangle, CheckCircle2, XCircle } from "lucide-react";
import type { MotHistory } from "@/lib/motHistory";
import { readings, historyWarnings } from "@/lib/motHistory";

const statusText: Record<MotHistory["status"], string> = {
  available: "History retrieved", not_found: "No matching record returned", not_configured: "MOT history service not configured",
  unavailable: "MOT history temporarily unavailable", auth_failed: "MOT history authentication failed — contact admin",
  rate_limited: "MOT history temporarily rate limited — retry later", invalid_response: "MOT history could not be verified",
};
const DEFECT_LABEL: Record<string, string> = {
  ADVISORY: "Advisory", MINOR: "Minor", MAJOR: "Major", DANGEROUS: "Dangerous", FAIL: "Fail item",
  PRS: "Repaired at test (PRS)", "USER ENTERED": "Tester note", "SYSTEM GENERATED": "System note", "NON SPECIFIC": "Non-specific",
};
const defectLabel = (d: { type: string; dangerous: boolean }) => d.dangerous ? "Dangerous" : DEFECT_LABEL[d.type] ?? d.type;
const formatDate = (date: string) => date.slice(0,10).split("-").reverse().join("/");
const number = (n: number) => n.toLocaleString("en-GB");
function MileageChart({ history }: Readonly<{ history: MotHistory }>) {
  const titleId = useId();
  const data = readings(history);
  if (data.length < 2) return null;
  const first = Date.parse(data[0].date.slice(0,10)), last = Date.parse(data[data.length-1].date.slice(0,10));
  const max = Math.max(1, ...data.map(d => d.miles));
  const points = data.map((d, i) => {
    const x = 12 + 276 * (last === first ? i / (data.length - 1) : (Date.parse(d.date.slice(0,10)) - first) / (last - first));
    return `${x},${88 - 76 * d.miles / max}`;
  }).join(" ");
  return <div className="space-y-1 mt-3">
    <p className="text-xs font-medium" id={titleId}>Mileage trend (miles; km converted)</p>
    <svg role="img" aria-labelledby={titleId} viewBox="0 0 300 100" preserveAspectRatio="none" className="w-full h-28 text-primary">
      <path d="M12 12V88H288" fill="none" stroke="currentColor" opacity=".2" vectorEffect="non-scaling-stroke" />
      <polyline points={points} fill="none" stroke="currentColor" strokeWidth="2" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
    <div className="flex justify-between gap-2 text-xs text-muted-foreground"><span>{formatDate(data[0].date)} · {number(Math.round(data[0].miles))} mi</span><span>{formatDate(data[data.length-1].date)} · {number(Math.round(data[data.length-1].miles))} mi</span></div>
  </div>;
}
export function MotHistoryPanel({ history, collectionMiles }: Readonly<{ history: MotHistory; collectionMiles?: string }>) {
  const list = readings(history), last = list[list.length-1]?.test, latest = history.tests?.[0];
  const warnings = historyWarnings(history, collectionMiles);
  return <section className="rounded-lg border border-border bg-muted/20 p-3 space-y-3 min-w-0" aria-label="DVSA MOT history">
    <div className="flex items-center gap-2 text-sm font-semibold"><History className="h-4 w-4 text-primary" />MOT history <span className="ml-auto text-xs font-normal text-muted-foreground">DVSA</span></div>
    {history.status !== "available" ? <p className="text-xs text-muted-foreground" role="status">{statusText[history.status]}. DVLA verification is separate.</p> : <>
      {history.outstandingRecall === "yes" && <p className="text-xs font-medium text-warning">Outstanding safety recall reported. Confirm details with the manufacturer.</p>}
      {history.outstandingRecall === "unknown" && <p className="text-xs text-muted-foreground">Recall status unverified — DVSA did not confirm whether a recall is outstanding.</p>}
      {history.outstandingRecall === "no" && <p className="text-xs text-muted-foreground">No outstanding recall reported by this response.</p>}
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-lg bg-card border border-border p-3 min-w-0">
          <p className="text-xs text-muted-foreground">Latest recorded mileage</p>
          <p className="text-lg font-semibold tabular-nums break-words">{last && last.mileage !== null ? number(last.mileage) + " " + last.unit : "Unavailable"}</p>
          {last && <p className="text-xs text-muted-foreground">{formatDate(last.completedDate)}</p>}
        </div>
        <div className="rounded-lg bg-card border border-border p-3 min-w-0">
          <p className="text-xs text-muted-foreground">Latest test</p>
          <p className="text-sm font-semibold flex items-center gap-1">{latest?.result === "PASSED" ? <><CheckCircle2 className="h-4 w-4 text-success" aria-hidden="true" />Pass</> : latest?.result === "FAILED" ? <><XCircle className="h-4 w-4 text-destructive" aria-hidden="true" />Fail</> : latest?.result ?? "Unavailable"}</p>
          <p className="text-xs text-muted-foreground">{latest ? formatDate(latest.completedDate) : history.firstMotDueDate ? "First MOT due " + formatDate(history.firstMotDueDate) : history.tests?.length === 0 ? "No recorded tests" : "No history supplied"}</p>
          {latest?.expiryDate && <p className="text-xs text-muted-foreground">Test expiry {formatDate(latest.expiryDate)}</p>}
        </div>
      </div>
      {warnings.map(w => <p key={w} className="flex gap-2 text-xs text-foreground"><AlertTriangle className="h-4 w-4 text-warning shrink-0" />{w}</p>)}
      {!!history.tests?.length && <details className="group">
        <summary className="text-sm font-medium cursor-pointer text-primary min-h-[44px] flex items-center">View MOT history ({history.tests.length} {history.tests.length === 1 ? "test" : "tests"})</summary>
        <MileageChart history={history} />
        <p className="mt-3 text-xs text-muted-foreground">Defects below were recorded at each historical test and may since have been repaired. They are not confirmed current defects.</p>
        <ol className="space-y-2 mt-3">
          {history.tests.map((test,i) => <li key={test.completedDate + i} className="rounded-lg border bg-card p-3 space-y-1">
            <div className="flex justify-between gap-2 text-sm font-medium"><span>{formatDate(test.completedDate)}</span><span>{test.result === "PASSED" ? "Pass" : test.result === "FAILED" ? "Fail" : test.result ?? "Result unavailable"}</span></div>
            <p className="text-xs text-muted-foreground">{test.mileage !== null ? number(test.mileage) + " " + test.unit : "Mileage unavailable"}{test.expiryDate ? " · Expiry " + formatDate(test.expiryDate) : ""}</p>
            {test.testNumber && <p className="text-xs text-muted-foreground">Test no. {test.testNumber}{test.dataSource ? " · " + test.dataSource.toUpperCase() : ""}</p>}
            {test.defects === null ? <p className="text-xs text-muted-foreground">Defect details not supplied.</p> : test.defects.length === 0 ? <p className="text-xs text-muted-foreground">No defects listed.</p> : <ul className="space-y-1">{test.defects.map((d,j) => <li key={j} className="text-xs break-words"><span className={d.dangerous || d.type === "MAJOR" ? "font-semibold text-destructive" : "font-medium"}>{defectLabel(d)}</span> · {d.text}</li>)}</ul>}
          </li>)}
        </ol>
      </details>}
      <p className="text-xs text-muted-foreground">Retrieved {history.checkedAt && Number.isFinite(Date.parse(history.checkedAt)) ? new Date(history.checkedAt).toLocaleString("en-GB", {timeZone:"Europe/London"}) + " UK" : "at an unknown time"}. Refresh before relying on it. Historic results do not establish current roadworthiness.</p>
    </>}
  </section>;
}
