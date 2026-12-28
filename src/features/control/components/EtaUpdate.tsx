import { useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { currentImpact, following, impactText, londonInstant, project } from "../eta";
import { saveReport } from "../etaApi";
import { clock, dayMinutes } from "../desktop/planTime";
import type { DayPlan, PlacedJob } from "../desktop/dayPlan";

type Props = Readonly<{ job: PlacedJob; plan: DayPlan; refresh: () => void; disabled: boolean }>;
const inputStyle = "mt-1 min-h-11 w-full min-w-0 rounded-lg border bg-background px-2 text-base";
type Request = Parameters<typeof saveReport>[0];

function Editor({ job, plan, refresh, disabled, close }: Props & Readonly<{ close: () => void }>) {
  const [day, setDay] = useState(plan.today);
  const [time, setTime] = useState("");
  const [transfer, setTransfer] = useState("");
  const [review, setReview] = useState<Request | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  const lock = useRef(false);
  const next = following(job, plan);
  const iso = londonInstant(day, time);
  const tomorrow = new Date(Date.parse(plan.today) + 86400000).toISOString().slice(0, 10);
  const minutes = transfer.trim() ? Number(transfer) : null;
  const allowsTransfer = !next || minutes == null || (Number.isInteger(minutes) && minutes >= 0 && minutes <= 1440);
  const preview = iso && allowsTransfer ? project(job, plan, iso, minutes) : null;
  const valid = preview && dayMinutes(iso, plan.today) >= plan.nowMin;
  const stage = job.stage === "road" ? "Delivery" : "Collection";
  const prepare = (undo: boolean) => {
    setError("");
    setReview({
      p_event: crypto.randomUUID(), p_job: job.id, p_version: job.updatedAt,
      p_previous: job.report?.event_id ?? null, p_undo: undo,
      p_eta: undo ? null : iso, p_next: !undo && minutes != null && next ? next.id : null,
      p_transfer: !undo && next ? minutes : null,
    });
  };
  const submit = async () => {
    if (!review || lock.current || disabled) return;
    lock.current = true;
    setPending(true);
    try {
      await saveReport(review);
      refresh();
      close();
    } catch {
      setError("Save not confirmed. Refresh and check the recorded ETA before retrying.");
    } finally {
      lock.current = false;
      setPending(false);
    }
  };
  if (review) return <div className="space-y-2">
    <strong>{review.p_undo ? "Undo your latest report?" : stage + " ETA · " + day + " " + time + " UK"}</strong>
    {!review.p_undo && preview && <p>{impactText(preview)}</p>}
    <p>Booked times stay unchanged. No message will be sent.</p>
    {error && <p role="alert">{error}</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="button" className="min-h-11" disabled={pending || disabled} onClick={submit}>{pending ? "Saving…" : "Confirm"}</Button>
      <Button type="button" variant="outline" className="min-h-11" disabled={pending} onClick={() => setReview(null)}>Back</Button>
    </div>
  </div>;
  return <div className="space-y-2">
    <div className="grid grid-cols-2 gap-2">
      <label className="min-w-0">UK date<select className={inputStyle} value={day} onChange={e => setDay(e.target.value)}>
        <option value={plan.today}>Today</option><option value={tomorrow}>Tomorrow</option>
      </select></label>
      <label className="min-w-0">{stage} ETA<input className={inputStyle} type="time" value={time} onChange={e => setTime(e.target.value)} /></label>
    </div>
    {next && <label className="block">Transfer to {next.ref} (minutes)
      <input type="number" inputMode="numeric" min="0" max="1440" placeholder="Unknown" className={inputStyle} value={transfer} onChange={e => setTransfer(e.target.value)} />
    </label>}
    {valid && <output className="block">{impactText(preview)}</output>}
    {time && !valid && <p role="alert">Check the UK time and transfer minutes. Use a future, unambiguous time.</p>}
    <div className="flex flex-wrap gap-2">
      <Button type="button" className="min-h-11" disabled={!valid || disabled} onClick={() => prepare(false)}>Review</Button>
      {job.report?.can_undo && <Button type="button" className="min-h-11" variant="outline" disabled={disabled} onClick={() => prepare(true)}>Undo</Button>}
      <Button type="button" className="min-h-11" variant="ghost" onClick={close}>Cancel</Button>
    </div>
  </div>;
}

export function EtaUpdate(props: Props) {
  const { job, plan } = props;
  const [editing, setEditing] = useState(false);
  if (!job.driverId || !["planned", "road"].includes(job.stage)) return null;
  const impact = currentImpact(job, plan);
  return <div className="px-3 pb-2 text-sm">
    {impact && <p className="font-medium">Controller {job.report.stage} ETA · {clock(dayMinutes(job.report.reported_eta, plan.today))}</p>}
    {impact && <p className={impact.gap < 0 ? "font-semibold text-destructive" : "text-muted-foreground"}>{impactText(impact)}</p>}
    {editing ? <Editor {...props} close={() => setEditing(false)} /> :
      <Button type="button" variant="ghost" className="min-h-11 px-1 text-primary" disabled={props.disabled} onClick={() => setEditing(true)}>Update ETA</Button>}
  </div>;
}
