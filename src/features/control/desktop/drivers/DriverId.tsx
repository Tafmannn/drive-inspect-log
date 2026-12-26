/**
 * A driver's company ID as customers see it. While the new company ID is
 * switched off, BasicDriverId shows the one the driver has now.
 */
import { useRef } from "react";
import { Link, useParams } from "react-router-dom";
import { ArrowLeft, Loader2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { DriverIdCard as BasicCard } from "@/features/onboarding/components/DriverIdCard";
import { DriverIdCard } from "@/features/onboarding/components/DriverIdCardV2";
import { useDigitalCredential, type DigitalIdCredential, type DigitalIdDisplayStatus } from "@/features/onboarding/hooks/useDigitalCredential";
import { useDigitalIdAdmin } from "@/features/onboarding/hooks/useDigitalIdAdmin";
import { useDigitalIdPhotoUrl } from "@/features/onboarding/hooks/useDigitalIdPhotoUrl";
import { ListLoadError } from "@/components/ListLoadError";
import { useProfilePhotoUrl } from "@/hooks/useProfilePhoto";
import { ConfirmAction } from "@/features/users/components/ConfirmAction";
import { Fact, Facts, quiet, small, Suggestion } from "../JobAdvice";
import { Act, Go, textLink } from "../job/parts";
import { Failed, Loading, Note, Page, PanelLoading, PanelSection } from "../platform/parts";
import { useToday } from "../platform/usePlatform";
import { momentIn, sinceText } from "../platform/when";
import { driverHref, driverSetUpHref } from "../admin/paths";
import { useDriverRecord, useDrivers } from "./useDrivers";

const EVENT: Record<string, string> = { issued: "Issued", photo_updated: "Photo changed", name_updated: "Name changed", org_changed: "Moved organisation", revoked: "Stopped", reactivated: "Started again" };
const eventText = (type: string) => EVENT[type] ?? type.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());

function heading(status: DigitalIdDisplayStatus): string {
  if (status === "active") return "Working, and shown as authorised";
  if (status === "grace") return "Last known to be working";
  return "Stopped, so customers can't be shown it";
}

function IdPanel({ credential, status, refresh }: { credential: DigitalIdCredential; status: DigitalIdDisplayStatus; refresh: () => Promise<void> }) {
  const { today } = useToday();
  const { busy, candidate, setCandidate, events, historyError, upload, reviewProfilePhoto, remove } = useDigitalIdAdmin(credential, refresh);
  const picker = useRef<HTMLInputElement>(null);
  const none = !credential.photo_path;
  const profile = <Act main={none} disabled={busy || !credential.org_id} onClick={() => void reviewProfilePhoto()}>Use their profile photo</Act>;
  const file = <Act disabled={busy || !credential.org_id} onClick={() => picker.current?.click()}>{busy && <Loader2 aria-hidden className="h-3.5 w-3.5 animate-spin" />}Choose a photo</Act>;
  return (
    <>
      <PanelSection>
        <h3 className="text-[15px] font-semibold leading-5">{heading(status)}</h3>
        <Facts>
          <Fact tone="none">Driver number {credential.driver_id}</Fact>
          <Fact tone={none ? "alert" : "ok"}>{none ? "No photo on it yet, so it shows their initials" : "Has a photo"}</Fact>
          <Fact tone={credential.company_phone ? "ok" : "alert"}>{credential.company_phone ? "Shows your company phone number" : "Your company phone number is missing, so customers can't ring to check"}</Fact>
          <Fact tone="none">Last checked {momentIn(credential.checked_at, today)}</Fact>
        </Facts>
        {candidate ? (
          <div className="space-y-3 rounded-[10px] bg-primary-soft p-3.5 text-[13px] leading-[18px]">
            <p className="text-sm font-semibold">Use this photo on their ID?</p>
            <img src={candidate.preview} alt="The driver, from their profile" className="h-36 w-36 rounded-[10px] object-cover" />
            <p className="text-xs text-foreground/80">A copy is kept for the ID, so changing their profile photo later won't change it.</p>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" className={small} disabled={busy} onClick={() => { const chosen = candidate.file; setCandidate(null); void upload(chosen); }}>Use this photo</Button>
              <Button size="sm" variant="outline" className={quiet} disabled={busy} onClick={() => setCandidate(null)}>Not this one</Button>
            </div>
          </div>
        ) : none ? <Suggestion title="Add a photo" reason="Customers check the face against the driver. Only an admin can change it.">{profile}{file}</Suggestion> : (
          <div className="flex flex-wrap gap-2">
            {file}{profile}
            <ConfirmAction title="Remove the photo from their ID?" description="It will show their initials until another photo is added." confirm="Remove" onConfirm={() => void remove()} trigger={<Button size="sm" variant="outline" className={quiet} disabled={busy}>Remove photo</Button>} />
          </div>
        )}
        <input ref={picker} type="file" accept="image/*" aria-label="Choose an ID photo" tabIndex={-1} className="hidden" onChange={(e) => { const chosen = e.target.files?.[0]; if (chosen) { void upload(chosen); } e.target.value = ""; }} />
      </PanelSection>
      <PanelSection title="History">
        {historyError ? <p className="text-[13px] leading-[18px] text-muted-foreground">The history couldn't be loaded.</p> : !events.length ? <p className="text-[13px] leading-[18px] text-muted-foreground">Nothing recorded yet.</p> : (
          <ul className="space-y-2 text-[13px] leading-[18px]">{events.map((e) => <li key={e.id} className="flex justify-between gap-3"><span className="min-w-0 break-words">{eventText(e.event_type)}</span><time dateTime={e.created_at} className="shrink-0 text-muted-foreground">{sinceText(e.created_at, today)}</time></li>)}</ul>
        )}
      </PanelSection>
    </>
  );
}

const Back = ({ userId }: { userId: string }) => <Go to={driverHref(userId, "/control/drivers")}><ArrowLeft aria-hidden className="h-3.5 w-3.5" />Back to driver</Go>;

export function BasicDriverId() {
  const { userId = "" } = useParams();
  const { data, isError, refetch } = useDriverRecord(userId);
  const { lines } = useDrivers();
  const line = lines?.find((l) => l.id === userId);
  const photo = useProfilePhotoUrl(line?.person.photoPath ?? null);
  const back = <Back userId={userId} />;
  if (isError && !data) return <Page title="Digital ID" tools={back}><Failed noun="this Digital ID" retry={refetch} /></Page>;
  if (!data) return <Page title="Digital ID" tools={back}><Loading rows={5} /></Page>;
  const { record } = data;
  if (!record) return <Page title="No Digital ID yet" detail="It shows here once they have driver details." tools={back}><div><Go main to={driverSetUpHref(userId)}>Add their details</Go></div></Page>;
  const name = record.full_name || line?.name || "Driver";
  return (
    <Page title={`${name}'s Digital ID`} detail="This is what the driver shows a customer who asks who they are." tools={back}>
      <div className="mx-auto max-w-[430px]"><BasicCard driver={record} name={name} photoUrl={photo} /></div>
      <p className="mx-auto max-w-[430px] text-xs leading-[18px] text-muted-foreground">It is made from their driver details and updates when those change. <Link className={textLink} to={driverSetUpHref(userId)}>Edit their details</Link></p>
    </Page>
  );
}

export function DriverId() {
  const { userId = "" } = useParams();
  const { credential, status, refresh } = useDigitalCredential(userId);
  const photo = useDigitalIdPhotoUrl(credential?.photo_path);
  const back = <Back userId={userId} />;
  if (status === "loading") return <Page title="Digital ID" tools={back} panelLabel="Company ID" panel={<PanelLoading />}><Loading rows={5} /></Page>;
  const show = credential && ["active", "grace", "revoked"].includes(status);
  if (!show) return (
    <Page title="Digital ID" tools={back}>
      <div className="rounded-[14px] border bg-card [box-shadow:var(--shadow-card)]">
        {status === "missing" ? <p className="px-6 py-10 text-center text-[13px] leading-[18px] text-muted-foreground"><span className="block text-sm font-semibold text-foreground">No Digital ID yet</span>It is issued once they have driver details and their account is active.</p> : <ListLoadError noun="this Digital ID" onRetry={refresh} />}
      </div>
    </Page>
  );
  return (
    <Page title={`${credential.full_name || "Driver"}'s Digital ID`} detail="This is what the driver shows a customer who asks who they are." tools={back} panelLabel="Company ID" panel={<IdPanel key={credential.credential_id} credential={credential} status={status} refresh={refresh} />}>
      {status === "grace" && <Note retry={refresh}>The connection dropped, so this is the last known status.</Note>}
      {status === "revoked" && <Note>This ID is not valid any more. It is shown here for your records only.</Note>}
      <div className="mx-auto max-w-[430px]"><DriverIdCard credential={credential} displayStatus={status} photoUrl={photo} /></div>
      <p className="mx-auto max-w-[430px] text-xs leading-[18px] text-muted-foreground">It says who the driver is and whether the company has authorised them. It isn't proof of identity or a driving licence check.</p>
    </Page>
  );
}
