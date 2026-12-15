import ExcelJS from "exceljs";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";

export type Table = { title: string; columns: string[]; rows: (string | number)[][] };

export async function toXlsx(reportTitle: string, tables: Table[]): Promise<Buffer> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Seu Elizes IA";
  for (const t of tables) {
    const ws = wb.addWorksheet(t.title.slice(0, 31).replace(/[\\/?*[\]:]/g, " "));
    ws.addRow([reportTitle]).font = { bold: true, size: 13 };
    ws.addRow([t.title]).font = { bold: true };
    ws.addRow([]);
    const header = ws.addRow(t.columns);
    header.font = { bold: true, color: { argb: "FFFFFFFF" } };
    header.eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF97316" } }; });
    t.rows.forEach((r) => ws.addRow(r));
    ws.columns.forEach((col) => { col.width = Math.min(40, Math.max(12, ...t.columns.map((c) => c.length + 2))); });
  }
  return Buffer.from(await wb.xlsx.writeBuffer());
}

export function toPdf(reportTitle: string, subtitle: string, tables: Table[]): Buffer {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" });
  doc.setFillColor(10, 10, 10);
  doc.rect(0, 0, doc.internal.pageSize.getWidth(), 60, "F");
  doc.setTextColor(249, 115, 22);
  doc.setFontSize(16);
  doc.text("SEU ELIZES IA", 30, 28);
  doc.setTextColor(255, 255, 255);
  doc.setFontSize(10);
  doc.text(`${reportTitle} — ${subtitle}`, 30, 46);
  let y = 80;
  for (const t of tables) {
    doc.setTextColor(20, 20, 20);
    doc.setFontSize(12);
    doc.text(t.title, 30, y);
    autoTable(doc, {
      startY: y + 8,
      head: [t.columns],
      body: t.rows.map((r) => r.map(String)),
      styles: { fontSize: 9 },
      headStyles: { fillColor: [249, 115, 22] },
      margin: { left: 30, right: 30 },
    });
    y = (doc as unknown as { lastAutoTable: { finalY: number } }).lastAutoTable.finalY + 30;
    if (y > doc.internal.pageSize.getHeight() - 80) { doc.addPage(); y = 50; }
  }
  return Buffer.from(doc.output("arraybuffer"));
}

export const brl = (cents: number) => `R$ ${(cents / 100).toFixed(2).replace(".", ",").replace(/\B(?=(\d{3})+(?!\d))/g, ".")}`;
