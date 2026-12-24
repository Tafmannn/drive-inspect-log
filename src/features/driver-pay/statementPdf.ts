import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { renderDriverStatement,statementReference } from "../../../supabase/functions/_shared/driverStatementPdf";
import type { Statement } from "./workspaceApi";

export function buildStatementPdf(statement: Statement): jsPDF {
 return renderDriverStatement(new jsPDF({unit:"mm",format:"a4",compress:true}),autoTable,statement);
}
export function downloadStatement(statement: Statement) {
 buildStatementPdf(statement).save("AXENTRA_PAY_"+statementReference(statement.id)+".pdf");
}
