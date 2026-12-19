import { useRef, useState } from "react";
import { readableState } from "./workspaceApi";

// One request ID is retained for an exact retry after a lost response. A changed
// payload must create a fresh request. Do not optimistically post financial data.
export function useAction(onSuccess?:()=>void) {
  const [busy,setBusy]=useState(false), [error,setError]=useState(""), [success,setSuccess]=useState("");
  const last=useRef<{ key:string; id:string }>();
  const running=useRef(false);
  async function run(key:string, action:(requestId:string)=>Promise<unknown>, message:string) {
    if(running.current)return false;
    running.current=true; setBusy(true); setError(""); setSuccess("");
    if(last.current?.key!==key)last.current={key,id:crypto.randomUUID()};
    try { await action(last.current.id);setSuccess(message);onSuccess?.();return true; }
    catch(e){setError(e instanceof Error?readableState(e.message):"Request failed.");return false;}
    finally{running.current=false;setBusy(false);}
  }
  return { busy,error,success,run };
}
