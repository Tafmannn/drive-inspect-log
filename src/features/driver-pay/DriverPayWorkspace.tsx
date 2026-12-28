import { jobDateIssue } from "@/features/driver-pay/jobDateIssue";
import { useState } from "react";
import { useAuth } from "@/context/AuthContext";
import { ControlShell,ControlHeader } from "@/features/control/components/shared/ControlShell";
import { PayNavigation } from "./PayNavigation";
import { PaySection } from "./PaySection";
import { isDated,usePayOrganisations,usePayWorkspace } from "./usePayWorkspace";
import { usePayPlace } from "./usePayPlace";
import { Field,LoadState,Notice,selectClass,Empty } from "./components/PayShared";

function Workspace({org,orgName,isSuperAdmin,focus,setFocus}:{org:string;orgName:string;isSuperAdmin:boolean;focus:boolean;setFocus:(focus:boolean)=>void}) {
 const {tab,from,to,setTab,setFrom,setTo,setRange}=usePayPlace();
 const {refresh,drivers,jobs,inbox}=usePayWorkspace(org,tab,from,to);
 const dated=isDated(tab);
 const refreshing=drivers.isFetching || (dated && jobs.isFetching) || inbox.isFetching;
 const ready=drivers.data && !drivers.error && (!dated || (!jobDateIssue(from,to) && !jobs.error));
 return <div className="space-y-4">
 {!focus&&<PayNavigation tab={tab} select={setTab} refresh={refresh} refreshing={refreshing} count={inbox.data?.length}
   from={from} to={to} setFrom={setFrom} setTo={setTo} setRange={setRange}/>}
 <LoadState loading={drivers.isLoading} error={drivers.error}/>
 {isDated(tab)&&<LoadState loading={jobs.isLoading} error={jobs.error}/>}
 {inbox.error && !focus && <p role="alert" className="text-sm text-warning">Review inbox unavailable. Refresh to check for outstanding items.</p>}
 {ready&&<PaySection tab={tab} org={org} orgName={orgName} isSuperAdmin={isSuperAdmin} drivers={drivers.data} jobs={jobs.data} range={{from,to}} refresh={refresh} setFocus={setFocus}/>}
 </div>;
}
export function DriverPayWorkspace() {
 const { user,isAdmin,isSuperAdmin }=useAuth();
 const {org,setOrg}=usePayPlace();
 // The agreement steps take over the page: header, organisation and tabs step aside.
 const [focus,setFocus]=useState(false);
 const organisations=usePayOrganisations();
 // Super admin must explicitly choose; admin never gets a default production
 // or cross-tenant org fallback.
 const selected=isSuperAdmin?org:organisations.data?.[0]?.id??"";
 if(!isAdmin&&!isSuperAdmin)return <Notice error>Staff access required.</Notice>;
 return <ControlShell className={"pay-shell overflow-visible"+(focus?" pay-focus":"")}>{!focus&&<ControlHeader title="Driver Pay & Settlements"/>}
 {focus&&<p className="text-sm font-medium">{organisations.data?.find(o=>o.id===selected)?.name}</p>}
 {organisations.error&&<button className="min-h-11 text-primary" type="button" onClick={()=>void organisations.refetch()}>Retry organisations</button>}
 <LoadState loading={organisations.isLoading} error={organisations.error}/>
 {!focus&&isSuperAdmin&&!!organisations.data?.length&&<Field label="Organisation"><select value={org} className={selectClass} onChange={e=>setOrg(e.target.value)}><option value="">Select organisation</option>{organisations.data?.map(o=><option key={o.id} value={o.id}>{o.name}</option>)}</select></Field>}
 {!focus&&!isSuperAdmin&&organisations.data?.length===1&&<p className="text-sm text-muted-foreground">{organisations.data[0].name}</p>}
 {selected&&organisations.data?.some(o=>o.id===selected)?<Workspace key={user?.id+":"+selected} org={selected} orgName={organisations.data.find(o=>o.id===selected)?.name??""} isSuperAdmin={isSuperAdmin} focus={focus} setFocus={setFocus}/>:!organisations.isLoading&&!organisations.error&&<Empty>{organisations.data?.length ? "Select an organisation to access its driver pay workspace." : "No organisations are available."}</Empty>}
 </ControlShell>;
}
