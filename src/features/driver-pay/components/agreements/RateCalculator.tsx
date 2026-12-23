import { Calculator, Minus, Plus } from "lucide-react";
import { bump, headlineText, payForMiles, plainDecimal, rateText, spread, totalFor, validRate, type AgreementForm, type Pay, type RealJob, type Terms } from "../../agreementModel";
import { LoadState } from "../PayShared";
import { Card } from "./AgreementUi";

const SHOWN = 6, LONGEST = 400;
interface Dial { label: string; value: string; text: string; step: string; set: (value: string) => AgreementForm }
/** The figures worth trying: the fee, the miles it covers and the rate. */
function dialsFor(form: AgreementForm, terms: Terms): Dial[] {
  const put = (pay: Pay) => ({ ...form, bases: form.bases.map(b => b.kind === pay.kind ? pay : b) }), money = (v: string) => validRate(v) ? rateText(v, "job", terms) : "Not set";
  return form.bases.flatMap((pay): Dial[] => {
    if (pay.unit !== "graduated_miles") return [{ label: pay.kind === "per_mile" ? "Rate per mile" : form.method === "flat" ? "Flat fee" : "Fee per job", value: pay.rate, text: money(pay.rate), step: pay.kind === "per_mile" ? "0.01" : "1", set: rate => put({ ...pay, rate }) }];
    if (form.method !== "flat") return [];
    const [covered, after] = pay.bands;
    return [{ label: "Miles covered", value: covered.upTo, text: validRate(covered.upTo) ? plainDecimal(covered.upTo.trim()) : "Not set", step: "5", set: upTo => put({ ...pay, bands: [{ ...covered, upTo }, after] }) },
      { label: "Rate after that", value: after.rate, text: money(after.rate), step: "0.01", set: rate => put({ ...pay, bands: [covered, { ...after, rate }] }) }];
  });
}
/** Try different rates and see what they pay on one distance and on the organisation's own jobs. Uses the payable calculation. */
export function RateCalculator({ form, change, terms, previous, jobs, miles, onMiles }: { form: AgreementForm; change: (f: AgreementForm) => void; terms: Terms; previous?: { version: number; terms: Terms }; jobs: { data?: RealJob[]; isLoading: boolean; error: unknown }; miles: string; onMiles: (miles: string) => void }) {
  const one = payForMiles(terms, miles), all = jobs.data ?? [], rows = spread(all, SHOWN), total = totalFor(terms, all);
  // Only a version in the same currency that also prices by distance is a fair comparison.
  const old = previous && previous.terms.currency === terms.currency && payForMiles(previous.terms, "100") && !previous.terms.rules.components.some(c => ["per_day", "daily_guarantee", "retainer", "hourly"].includes(c.kind)) ? previous : undefined, oldTotal = old && totalFor(old.terms, all);
  return <Card icon={Calculator} title="Rate calculator" hint="Changes here also change the rates in this agreement">
    <div className="ag-dials">{dialsFor(form, terms).map(d => <div key={d.label}><span>{d.label}</span><div role="group" aria-label={"Try a different " + d.label.toLowerCase()}><button type="button" aria-label={`Lower ${d.label.toLowerCase()}`} disabled={!validRate(d.value) || Number(d.value) <= Number(d.step)} onClick={() => change(d.set(bump(d.value, d.step, false)))}><Minus aria-hidden="true"/></button><output>{d.text}</output><button type="button" aria-label={`Raise ${d.label.toLowerCase()}`} onClick={() => change(d.set(bump(d.value, d.step, true)))}><Plus aria-hidden="true"/></button></div></div>)}</div>
    <div className="ag-slide"><label><span>A job of <b>{validRate(miles) ? plainDecimal(miles.trim()) : "0"} miles</b></span><input type="range" min={5} max={LONGEST} step={5} value={validRate(miles) ? Math.min(Number(miles), LONGEST) : 0} onChange={e => onMiles(e.target.value)}/></label>
      {one ? <><dl>{one.lines.map(l => <div className="ag-row" key={l.kind}><dt>{l.label}</dt><dd>{l.amount}</dd></div>)}{one.vat && <div className="ag-row"><dt>{terms.vat_mode === "inclusive" ? "VAT, included above" : "VAT added"}</dt><dd>{one.vat}</dd></div>}</dl><p className="ag-pays"><span>Driver earns</span><strong>{one.total}</strong></p></> : <p className="ag-say">Complete the rates to see what the driver would earn.</p>}</div>
    <h3 className="ag-sub">On your own jobs</h3><LoadState loading={jobs.isLoading} error={jobs.error}/>
    {jobs.data && !all.length && <p className="ag-say">No jobs have a measured route yet. Use the slider instead.</p>}
    {!!rows.length && total && <><table className="ag-real"><thead><tr><th scope="col">Job</th>{old && <th scope="col">Version {old.version}</th>}<th scope="col">This rate</th></tr></thead><tbody>{rows.map(j => <tr key={j.id}><th scope="row">{j.from} to {j.to}<small>{j.miles} miles</small></th>{old && <td>{payForMiles(old.terms, j.miles)?.total ?? "Unknown"}</td>}<td><b>{payForMiles(terms, j.miles)?.total ?? "Unknown"}</b></td></tr>)}</tbody>
      <tfoot><tr><th scope="row">{all.length === 1 ? "1 job" : `All ${all.length} latest jobs`}<small>Average per mile</small></th>{old && <td>{oldTotal?.total ?? "Unknown"}<small>{oldTotal?.perMile}</small></td>}<td><b>{total.total}</b><small>{total.perMile}</small></td></tr></tfoot></table>
      <p className="ag-was">Standard rate on the planned route, before waiting, premiums and expenses.{old && ` Version ${old.version} pays ${headlineText(old.terms)}.`}</p></>}
    {!!rows.length && !total && <p className="ag-say">Complete the rates to compare them on {all.length === 1 ? "1 job" : `${all.length} jobs`}.</p>}</Card>;
}
