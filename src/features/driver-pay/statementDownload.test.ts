import { expect,it,vi } from "vitest";
import type { Statement } from "./workspaceApi";

const mock=vi.hoisted(()=>({save:vi.fn()}));
vi.mock("../../../supabase/functions/_shared/driverStatementPdf",async original=>({...await original<object>(),renderDriverStatement:()=>({save:mock.save})}));
import { downloadStatement } from "./statementPdf";

it("downloads a statement under its short number, not the full internal id",()=>{
 downloadStatement({id:"3f8a21c4-0000-4000-8000-000000000000"} as Statement);
 expect(mock.save).toHaveBeenCalledExactlyOnceWith("AXENTRA_PAY_3F8A21C4.pdf");
});
