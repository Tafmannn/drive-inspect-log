import {it,expect} from "vitest";
import {parseStatement,suggestDriver,major} from "./statementImport";
it("preserves pennies and quoted descriptions and skips incoming transfers",()=>{
 const rows=parseStatement('Date,Amount,Description,Currency\r\n24/12/2026,"-1,245.06","Sam, ""job""",GBP\r\n2026-12-23,20,Refund,GBP');
 expect(rows).toEqual([{date:"2026-12-24",minor:"124506",description:'Sam, "job"',reference:""}]);
 expect(major("5")).toBe("0.05");
});
it.each(["31/02/2026,1,GBP","01/12/2026,1.203,GBP","01/12/2026,5,EUR","01/12/2026,-5,GBP","01/12/2026,1,2,GBP"])("rejects ambiguous debits %s",line=>{
 expect(()=>parseStatement("Date,Debit,Currency\n"+line)).toThrow("Row 2");
});
it("never guesses between duplicate names or substrings",()=>{
 const d={id:"a",name:"Sam Driver",active:true};
 expect(suggestDriver("Sam Driver",[d,{...d,id:"b"}])).toBeUndefined();
 expect(suggestDriver("Sam Drivers",[d])).toBeUndefined();
});
