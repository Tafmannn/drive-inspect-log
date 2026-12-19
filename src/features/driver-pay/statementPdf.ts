import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { renderDriverStatement } from "../../../supabase/functions/_shared/driverStatementPdf";
import type { Statement } from "./workspaceApi";

export function buildStatementPdf(statement: Statement): jsPDF {
 return renderDriverStatement(new jsPDF(),autoTable,statement);
}
export function downloadStatement(statement: Statement) {
 buildStatementPdf(statement).save("driver-settlement-"+statement.id+".pdf");
}
