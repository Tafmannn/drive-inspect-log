/** One driver: what they need, their licence, how they work, their pay terms and their files. */
import { useParams, useSearchParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { ProfilePhotoUpload } from "@/features/users/components/ProfilePhotoUpload";
import { DRIVER_DOC_SLOTS, PAYOUT_TERMS, RIGHT_TO_WORK } from "@/features/onboarding/lib/driverSetUp";
import { resolveBackTarget } from "@/lib/navigationUtils";
import { driverSetUpHref, USERS } from "../admin/paths";
import { inSentence } from "../jobs/jobLines";
import { Card, Go } from "../job/parts";
import { Failed, Loading, Page, PanelLoading, PanelSection } from "../platform/parts";
import { dayText, listText } from "../platform/when";
import { DocumentsCard } from "../records/DocumentsCard";
import { Details } from "../records/parts";
import { ContactSection, DriverAdvice, DriverFacts, RecentSection } from "./DriverList";
import { employmentText, headingOf, jobsHref } from "./drivers";
import { useDriverRecord, useDrivers } from "./useDrivers";

const nameOf = (options: readonly { value: string; label: string }[], value: string | null | undefined) => options.find((o) => o.value === value)?.label ?? (value ? value.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()) : null);

export function DriverPage() {
  const { userId = "" } = useParams();
  const [params] = useSearchParams();
  const { lines, loading, failed, retry, missing, today, recent } = useDrivers();
  const { data, isError, refetch } = useDriverRecord(userId);
  const to = resolveBackTarget(params, "/control/drivers");
  const back = <Go to={to}><ArrowLeft aria-hidden className="h-3.5 w-3.5" />{to.startsWith("/control/drivers") ? "All drivers" : "Back"}</Go>;
  if (isError && !data) return <Page title="Driver" tools={back}><Failed noun="this driver" retry={refetch} /></Page>;
  if (!data || (loading && !failed)) return <Page title="Driver" tools={back} panelLabel="What they need" panel={<PanelLoading />}><Loading rows={6} /></Page>;

  const line = lines?.find((l) => l.id === userId);
  const { record, terms } = data;
  if (!record) return (
    <Page title={line?.name ?? "This driver isn't here"} detail={line ? "They have no driver details yet, so they can't see jobs or be given one." : "They may have been removed, or the link is wrong."} tools={back}>
      {line && <div><Go to={driverSetUpHref(userId)} main>Add their details</Go></div>}
    </Page>
  );
  const name = line?.name ?? record.display_name ?? record.full_name;
  const address = [record.address_line1, record.address_line2, record.city, record.postcode].filter(Boolean).join(", ");
  const can = [record.manual_capable && "manual", record.automatic_capable && "automatic", record.ev_capable && "electric", record.prestige_approved && "prestige"].filter((v): v is string => !!v);
  return (
    <Page
      title={name} panelLabel="What they need"
      detail={`${employmentText(record.employment_type)}${record.created_at ? `, added ${inSentence(dayText(record.created_at, today))}` : ""}${record.is_active ? "" : ", not working at the moment"}`}
      missing={failed ? [...missing, { text: "What they need couldn't be checked.", retry }] : missing}
      tools={<>{back}<Go to={`/admin/drivers/${userId}/id`}>Digital ID</Go><Go to={driverSetUpHref(userId)} main={!line?.need}>Edit details</Go></>}
      panel={line ? <>
        <PanelSection>
          <h3 className="text-[15px] font-semibold leading-5">{headingOf(line)}</h3>
          <DriverFacts line={line} />
          <DriverAdvice line={line} />
          <div className="flex flex-wrap gap-2"><Go to={jobsHref(name)}>See their jobs</Go><Go to={`${USERS}?person=${userId}`}>Sign-in and access</Go></div>
        </PanelSection>
        <RecentSection perf={recent.data?.[record.id]} failed={recent.isError} loading={recent.isLoading} />
        <ContactSection line={line} />
      </> : null}
    >
      <Card title="Licence and right to work">
        <div className="flex gap-6">
          <div className="w-24 shrink-0"><ProfilePhotoUpload layout="hero" userId={userId} orgId={record.org_id} currentPath={line?.person.photoPath ?? null} displayName={name} /></div>
          <div className="min-w-0 flex-1">
            <Details rows={[
              ["Licence number", record.licence_number], ["Licence ends", record.licence_expiry && dayText(record.licence_expiry, today)],
              ["Can drive", record.licence_categories?.length ? record.licence_categories.join(", ") : null], ["Endorsements", record.endorsements, "None recorded"],
              ["Right to work", nameOf(RIGHT_TO_WORK, record.right_to_work)], ["Trade plate", record.trade_plate_number],
            ]} />
          </div>
        </div>
      </Card>
      <Card title="How they work">
        <Details rows={[
          ["Starts from", record.home_postcode], ["Most miles in a day", record.max_daily_distance ? `${record.max_daily_distance} miles` : null, "No limit set"],
          ["Prefers", record.preferred_regions?.length ? listText(record.preferred_regions, 9) : null, "No preference"], ["Won't go to", record.unavailable_regions?.length ? listText(record.unavailable_regions, 9) : null, "Nowhere ruled out"],
          ["Drives", can.length ? `${listText(can, 4)}`.replace(/^./, (c) => c.toUpperCase()) : null, "Nothing ticked"], ["Availability", record.availability_notes, "Nothing noted"],
        ]} />
      </Card>
      <Card title="Home and emergency contact">
        <Details rows={[
          ["Address", address], ["Date of birth", record.date_of_birth && new Date(`${record.date_of_birth}T12:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" })],
          ["Emergency contact", record.emergency_contact_name], ["Their phone", record.emergency_contact_phone],
        ]} />
      </Card>
      <Card title="Pay">
        <Details rows={[
          ["Paid", terms === undefined ? "Couldn't be checked" : nameOf(PAYOUT_TERMS, terms), "No terms set"], ["Bank details", record.bank_captured ? "Held securely elsewhere" : null, "Not marked as held"],
          ["Notes", record.notes, "None"],
        ]} />
      </Card>
      <DocumentsCard orgId={record.org_id ?? ""} owner="driver" id={record.id} slots={DRIVER_DOC_SLOTS} />
    </Page>
  );
}
