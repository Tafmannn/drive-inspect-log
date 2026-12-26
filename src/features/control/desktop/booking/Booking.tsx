/** New and edited jobs on a wide screen: the whole form on one page, with what is still missing kept beside it. */
import { Check, Circle, Loader2, TriangleAlert } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { WORKSPACE_SECTIONS } from "@/features/jobs/components/JobFormWorkspace";
import { cn } from "@/lib/utils";
import { JobForm, type JobDeskProps } from "@/pages/JobForm";
import { quiet, small } from "../JobAdvice";
import { Card, textLink } from "../job/parts";
import { plural } from "../planTime";
import { Failed, Loading, Page, PanelSection, Pair } from "../platform/parts";
import "./booking.css";

type Ready = NonNullable<JobDeskProps["ready"]>;
const NAMES = { vehicle: "Client and vehicle", pickup: "Collection", delivery: "Delivery", operations: "Price and driver" } as const;
const NOT_SET = new Set(["Not set", "Not set — price later", "Unassigned — assign later"]);

/** The phone joins short facts with dots. Here they read as a list, and a name that is also the company is said once. */
const inWords = (text: string) => [...new Set(text.split(" · "))].join(", ");

function bookingTitle(isEdit: boolean, reviewing: boolean, registration: string, missing: number): string {
  const name = registration || (isEdit ? "this job" : "the new job");
  if (reviewing) return `Check ${name} before saving`;
  if (isEdit) return `Edit ${name}`;
  if (!registration) return "New job";
  return missing ? `New job for ${registration}` : `${registration} is ready to check`;
}

function Progress({ ready, isEdit }: { ready: Ready; isEdit: boolean }) {
  return (
    <ul className="-mx-2 space-y-0.5">
      {WORKSPACE_SECTIONS.map(({ id }) => {
        const left = ready.problems[id];
        const Icon = left.length ? isEdit ? TriangleAlert : Circle : Check;
        return (
          <li key={id}>
            <button type="button" onClick={() => ready.onOpen(id)} className="flex w-full items-start gap-2.5 rounded-md px-2 py-1.5 text-left text-[13px] leading-[18px] transition-colors hover:bg-muted">
              <Icon aria-hidden className={cn("mt-px h-4 w-4 shrink-0", left.length ? isEdit ? "text-warning" : "text-muted-foreground" : "text-success")} />
              <span className="min-w-0"><span className="block font-semibold">{NAMES[id]}</span><span className="block text-muted-foreground">{!left.length ? "Nothing missing" : left.length === 1 ? left[0] : `${plural(left.length, "detail")} needed`}</span></span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

function Panel({ isEdit, ready, onLeave }: { isEdit: boolean; ready: Ready; onLeave: () => void }) {
  const spin = <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />;
  return (
    <div>
      <PanelSection title={ready.reviewing ? "Last check" : "What is needed"}>
        {ready.reviewing ? (
          <label className="flex cursor-pointer items-start gap-2.5 text-[13px] leading-[18px]">
            <Checkbox checked={ready.confirmed} disabled={ready.busy} onCheckedChange={(v) => ready.onConfirm(v === true)} className="mt-px" />
            <span>I have checked these details, including anything left blank.</span>
          </label>
        ) : <Progress ready={ready} isEdit={isEdit} />}
      </PanelSection>
      <PanelSection title="So far">
        <dl className="space-y-1.5">
          <Pair label="Client">{ready.client === "Client not linked" ? "Not chosen yet" : inWords(ready.client)}</Pair>
          <Pair label="Route">{ready.route === "Route distance unavailable" ? "Not worked out yet" : ready.route.startsWith("Calculating") ? "Working it out" : inWords(ready.route)}</Pair>
          <Pair label="Driver">{ready.driver ?? "Not chosen yet"}</Pair>
          {ready.price && <Pair label="Price">{ready.price.replace(/^Job price /, "").replace("not set", "Not set")}</Pair>}
        </dl>
      </PanelSection>
      <div className="space-y-3 border-t px-5 py-[18px]"><div className="flex flex-wrap gap-2">
        {ready.reviewing ? <>
          <Button type="button" size="sm" className={small} disabled={ready.busy || !ready.confirmed || ready.routeLoading} onClick={ready.onSave}>{ready.busy && spin}{isEdit ? "Save changes" : "Create job"}</Button>
          <Button type="button" size="sm" variant="outline" className={quiet} disabled={ready.busy} onClick={() => ready.onOpen("vehicle")}>Go back and change</Button>
        </> : <>
          <Button type="button" size="sm" className={small} disabled={ready.busy || ready.routeLoading} onClick={ready.onCheck}>{ready.routeLoading && spin}{ready.routeLoading ? "Working out the route" : isEdit ? "Check changes" : "Check details"}</Button>
          {isEdit ? <Button type="button" size="sm" variant="outline" className={quiet} disabled={ready.busy} onClick={onLeave}>Cancel</Button>
            : <Button type="button" size="sm" variant="outline" className={quiet} disabled={ready.busy} onClick={ready.onSaveDraft}>Save draft and close</Button>}
        </>}
      </div>
      <p className="text-xs leading-4 text-muted-foreground">{ready.reviewing && !isEdit ? "Creating the job puts it on the plan straight away. A price or driver left blank can be added later." : isEdit ? "Nothing changes until you save." : "Your entries are kept on this computer as you type. No job exists until you create it."}</p></div>
    </div>
  );
}

function Review({ ready }: { ready: Ready }) {
  return (
    <div className="grid items-start gap-4 min-[1240px]:grid-cols-2">
      {WORKSPACE_SECTIONS.map(({ id }) => (
        <Card key={id} title={NAMES[id]} side={<button type="button" className={`${textLink} text-[13px]`} onClick={() => ready.onOpen(id)}>Change<span className="sr-only"> {NAMES[id].toLowerCase()}</span></button>}>
          <dl className="space-y-2">
            {ready.details[id].map(([label, value]) => {
              const blank = !value?.trim() || NOT_SET.has(value);
              return <Pair key={label} label={label} tone={blank ? "muted" : undefined}><span className="whitespace-pre-wrap break-words">{blank ? id === "operations" && label === "Driver" ? "Not chosen yet" : "Not set" : inWords(value)}</span></Pair>;
            })}
          </dl>
          {id === "vehicle" && ready.compliance && <div className="mt-3 border-t pt-3">{ready.compliance}</div>}
        </Card>
      ))}
    </div>
  );
}

function Layout({ isEdit, state, retry, onLeave, ready }: JobDeskProps) {
  if (!ready) return <Page title="Edit job">{state === "loading" ? <Loading rows={6} /> : <><Failed noun="this job" retry={retry} /><p className="text-[13px] text-muted-foreground">Nothing has been changed. <button type="button" className={textLink} onClick={onLeave}>Go back</button></p></>}</Page>;
  const missing = Object.values(ready.problems).flat().length;
  return (
    <Page
      title={bookingTitle(isEdit, ready.reviewing, ready.registration, missing)}
      detail={ready.reviewing ? "Read it through once. This is what will be saved." : missing ? `${plural(missing, "detail")} still needed. Fill them in any order.` : "Everything needed is filled in."}
      panelLabel="This booking" panel={<Panel isEdit={isEdit} ready={ready} onLeave={onLeave} />}
    >
      {ready.reviewing && <Review ready={ready} />}
      {/* The form stays on the page during the last check, so what is saved is what was typed. */}
      <div hidden={ready.reviewing}>{ready.form}</div>
      {ready.dialogs}
    </Page>
  );
}

export const Booking = () => <JobForm Desk={Layout} />;
