"use client";
export type Col = { key: string; title: string; num?: boolean };
export type Report = { title: string; columns: Col[]; rows: Record<string, unknown>[] };

const fileName = (t: string, ext: string) => `${t.replace(/[^\p{L}\p{N}]+/gu, "_")}_${new Date().toLocaleDateString("sv-SE")}.${ext}`;
function download(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob); a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 2000);
}

/** CSV для Excel с русской локалью: разделитель «;», BOM для кириллицы */
export function exportCSV(r: Report) {
  const esc = (v: unknown) => {
    if (v == null) return "";
    const s = typeof v === "number" ? String(v).replace(".", ",") : String(v);
    return /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const lines = [r.columns.map((c) => esc(c.title)).join(";"), ...r.rows.map((row) => r.columns.map((c) => esc(row[c.key])).join(";"))];
  download(new Blob(["﻿" + lines.join("\r\n")], { type: "text/csv;charset=utf-8" }), fileName(r.title, "csv"));
}

export async function exportXLSX(r: Report) {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Отчёт");
  ws.addRow([r.title]).font = { bold: true, size: 14 };
  ws.addRow([`Сформирован: ${new Date().toLocaleString("ru-RU", { timeZone: "Asia/Almaty" })}`]);
  ws.addRow([]);
  const head = ws.addRow(r.columns.map((c) => c.title));
  head.font = { bold: true };
  head.eachCell((c) => { c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFF1F5F9" } }; });
  for (const row of r.rows) ws.addRow(r.columns.map((c) => (c.num && row[c.key] != null ? Number(row[c.key]) : row[c.key] ?? "")));
  r.columns.forEach((c, i) => {
    const col = ws.getColumn(i + 1);
    col.width = Math.min(45, Math.max(10, c.title.length + 2, ...r.rows.slice(0, 200).map((x) => String(x[c.key] ?? "").length + 2)));
    if (c.num) col.numFmt = "#,##0.###";
  });
  ws.views = [{ state: "frozen", ySplit: 4 }];
  const buf = await wb.xlsx.writeBuffer();
  download(new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" }), fileName(r.title, "xlsx"));
}

/** PDF: открывается окно печати браузера → «Сохранить как PDF» */
export function exportPDF() { window.print(); }
