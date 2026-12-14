/**
 * Разбор «Итогового отчёта» кассы: берём таблицу «Акт реализации»
 * (Наименование · Кол-во · Сумма), период и торговую точку.
 * Работает и с PDF (через pdf.js), и с текстом, скопированным со страницы кассы.
 */
export type PosLine = { pos_name: string; qty: number; sum: number };
export type PosReport = { period: string | null; location: 1 | 2 | null; lines: PosLine[]; reportTotal: number | null; linesTotal: number };

const num = (s: string) => Number(s.replace(/[\s  ]/g, "").replace(",", "."));
const isNum = (s: string) => /^-?[\d\s  ]+(,\d+)?$/.test(s.trim()) && /\d/.test(s);

export function parsePosText(text: string): PosReport {
  const rows = text.split(/\r?\n/).map((l) => l.split("\t").map((c) => c.trim()).filter(Boolean)).filter((r) => r.length);
  const flat = text.replace(/\s+/g, " ");
  const pm = flat.match(/за\s+(\d{2}\.\d{2}\.\d{4}\s+\d{1,2}:\d{2}(?::\d{2})?\s*-\s*\d{2}\.\d{2}\.\d{4}\s+\d{1,2}:\d{2}(?::\d{2})?)/);
  const period = pm ? pm[1].replace(/\s*-\s*/, " - ") : null;
  const location = /есенжанов|esenjan/i.test(flat) ? 2 : /навои|navoi/i.test(flat) ? 1 : null;

  // начало таблицы: строка-заголовок «Наименование … Кол-во … Сумма» (или подпись «Акт реализации»)
  let start = rows.findIndex((r) => r.join(" ").includes("Наименование") && /Кол-?во/i.test(r.join(" ")));
  if (start < 0) start = rows.findIndex((r) => /Акт реализации/i.test(r.join(" ")));
  const lines: PosLine[] = [];
  let reportTotal: number | null = null;
  if (start >= 0) {
    for (const r of rows.slice(start + 1)) {
      const joined = r.join(" ");
      if (/^Итого/i.test(r[0])) { const n = r.filter(isNum); reportTotal = n.length ? num(n[n.length - 1]) : null; break; }
      if (!/^\d+\.$/.test(r[0]) || r.length < 4) continue; // повтор заголовка на новой странице и т.п.
      if (!isNum(r[r.length - 1]) || !isNum(r[r.length - 2])) continue;
      const name = r.slice(1, -2).join(" ").trim();
      if (!name || joined.includes("Наименование")) continue;
      lines.push({ pos_name: name, qty: num(r[r.length - 2]), sum: num(r[r.length - 1]) });
    }
  }
  return { period, location, lines, reportTotal, linesTotal: lines.reduce((s, l) => s + l.sum, 0) };
}

/** PDF → текст «строка = ячейки через табуляцию» (по координатам текста) */
export async function pdfToText(data: ArrayBuffer): Promise<string> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  if (typeof window !== "undefined") pdfjs.GlobalWorkerOptions.workerSrc = "/pdf.worker.min.mjs";
  const doc = await pdfjs.getDocument({ data: new Uint8Array(data) }).promise;
  const out: string[] = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const content = await page.getTextContent();
    const byY = new Map<number, { x: number; s: string }[]>();
    for (const it of content.items as { str: string; transform: number[] }[]) {
      if (!it.str || !it.str.trim()) continue;
      const y = Math.round(it.transform[5] / 3) * 3;
      const key = [...byY.keys()].find((k) => Math.abs(k - y) <= 3) ?? y;
      if (!byY.has(key)) byY.set(key, []);
      byY.get(key)!.push({ x: it.transform[4], s: it.str.trim() });
    }
    [...byY.entries()].sort((a, b) => b[0] - a[0])
      .forEach(([, cells]) => out.push(cells.sort((a, b) => a.x - b.x).map((c) => c.s).join("\t")));
  }
  return out.join("\n");
}

/** Подсказка: самое похожее блюдо меню для названия из кассы */
const norm = (s: string) => s.toLowerCase().replace(/ё/g, "е").replace(/(\d),(\d)/g, "$1.$2")
  .replace(/(\d)([a-zа-я])/g, "$1 $2").replace(/[«»"().,\-–№]/g, " ").replace(/(\d) (\d)/g, "$1.$2")
  .split(/\s+/).filter(Boolean).map((w) => (w === "гр" || w === "грамм" ? "г" : w === "l" || w === "литр" ? "л" : w)).join(" ");
const tokens = (s: string) => new Set(norm(s).split(" ").map((w) => (/^\d/.test(w) ? w.replace(/\.0+$/, "") : w.slice(0, 5))));
const STOP = new Set(["шт", "кг", "г", "л", "мл", "порци", "порц", "на", "с", "и", "по", "в"]);
/** price — цена за 1 шт по отчёту кассы (сумма / кол-во), помогает выбрать нужный размер порции */
export function suggestMenuItem<T extends { id: string; name: string; price?: number | null }>(posName: string, items: T[], price?: number): T | null {
  const a = tokens(posName);
  const wordsA = [...a].filter((x) => !/^\d/.test(x) && !STOP.has(x));
  let best: T | null = null, bestScore = 0;
  for (const it of items) {
    const b = tokens(it.name);
    if (!wordsA.some((x) => b.has(x))) continue; // нужно совпадение хотя бы одного значимого слова
    const numsA = [...a].filter((x) => /^\d/.test(x)), numsB = [...b].filter((x) => /^\d/.test(x));
    if (numsA.length && numsA.some((n) => !numsB.includes(n))) continue; // вес/объём должен совпадать
    const inter = [...a].filter((x) => b.has(x)).length;
    let score = inter / Math.max(a.size, 1) + inter / (b.size * 4);
    if (price && it.price && Math.abs(price - Number(it.price)) / Number(it.price) <= 0.15) score += 0.6;
    if (score > bestScore) { bestScore = score; best = it; }
  }
  return bestScore >= 0.5 ? best : null;
}
