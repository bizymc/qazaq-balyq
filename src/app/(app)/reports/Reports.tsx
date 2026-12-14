"use client";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useToast } from "@/components/Toast";
import { Empty, Field, PageTitle, Spinner } from "@/components/ui";
import { MOVEMENT_LABEL, REASON_LABEL, STATUS_LABEL, almatyDayEndISO, almatyDayStartISO, fmtDateTime, fmtNum, todayAlmaty } from "@/lib/format";
import { exportCSV, exportPDF, exportXLSX, type Report } from "@/lib/export";
import type { HistoryRow, ProductRow, TransferRow } from "@/lib/types";

const TYPES = [
  ["stock1", "1. Остатки Navoi"], ["stock2", "2. Остатки Esenjan"], ["stockAll", "3. Общий остаток"],
  ["receipts", "4. Приход за период"], ["expenses", "5. Расход за период"], ["transfers", "6. Перемещения"],
  ["inventory", "7. Инвентаризация"], ["diffs", "8. Недостачи и излишки"], ["product", "9. Движение продукта"], ["staff", "10. История работы сотрудников"],
  ["shortages", "11. Минус-лист (продано больше, чем было)"],
] as const;
type T = (typeof TYPES)[number][0];
const needsPeriod = (t: T) => !t.startsWith("stock");
const monthStart = () => todayAlmaty().slice(0, 8) + "01";

export default function Reports() {
  const toast = useToast();
  const [type, setType] = useState<T>("stockAll");
  const [from, setFrom] = useState(monthStart());
  const [to, setTo] = useState(todayAlmaty());
  const [loc, setLoc] = useState("");
  const [productId, setProductId] = useState("");
  const [userId, setUserId] = useState("");
  const [products, setProducts] = useState<{ id: string; name: string }[]>([]);
  const [users, setUsers] = useState<{ id: string; full_name: string }[]>([]);
  const [report, setReport] = useState<Report | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const sb = supabaseBrowser();
    sb.from("products").select("id, name").order("name").then(({ data }) => setProducts(data ?? []));
    sb.from("profiles").select("id, full_name").order("full_name").then(({ data }) => setUsers(data ?? []));
  }, []);

  async function build() {
    setBusy(true); setReport(null);
    try { setReport(await makeReport()); } catch (e) { toast(String((e as Error).message ?? e), "error"); }
    setBusy(false);
  }

  async function hist(opts: { movements?: string[]; product?: string; user?: string }) {
    let q = supabaseBrowser().from("v_history").select("*").gte("business_date", from).lte("business_date", to).order("id").limit(50000);
    if (loc) q = q.eq("location_id", Number(loc));
    if (opts.movements) q = q.in("movement", opts.movements);
    if (opts.product) q = q.eq("product_id", opts.product);
    if (opts.user) q = q.eq("user_id", opts.user);
    const { data, error } = await q;
    if (error) throw error;
    return (data ?? []) as HistoryRow[];
  }
  const histCols = [
    { key: "date", title: "Дата и время" }, { key: "bdate", title: "Смена" }, { key: "loc", title: "Точка" }, { key: "op", title: "Операция" }, { key: "product", title: "Продукт" },
    { key: "qty", title: "Количество", num: true }, { key: "unit", title: "Ед." }, { key: "user", title: "Сотрудник" }, { key: "reason", title: "Причина" },
    { key: "price", title: "Цена", num: true }, { key: "supplier", title: "Поставщик" }, { key: "comment", title: "Комментарий" },
  ];
  const histRow = (r: HistoryRow) => ({ date: fmtDateTime(r.created_at), bdate: r.business_date?.split("-").reverse().join("."), loc: r.location_name, op: MOVEMENT_LABEL[r.movement], product: r.product_name, qty: Number(r.qty), unit: r.unit_name,
    user: r.user_name, reason: r.reason ? REASON_LABEL[r.reason] : "", price: r.unit_price, supplier: r.supplier ?? "", comment: r.comment ?? "" });
  const period = `${from.split("-").reverse().join(".")}–${to.split("-").reverse().join(".")}`;

  async function makeReport(): Promise<Report> {
    const sb = supabaseBrowser();
    if (type.startsWith("stock")) {
      const { data, error } = await sb.from("v_stock").select("*").eq("is_archived", false).order("sort_order").order("product_name");
      if (error) throw error;
      const rows = (data ?? []) as ProductRow[];
      if (type === "stockAll") return { title: "Общий остаток двух точек", columns: [
        { key: "category_name", title: "Категория" }, { key: "product_name", title: "Продукт" }, { key: "unit_name", title: "Ед." },
        { key: "navoi_qty", title: "Navoi", num: true }, { key: "esenjan_qty", title: "Esenjan", num: true }, { key: "on_hand_qty", title: "Общий остаток", num: true },
        { key: "in_transit_qty", title: "В пути", num: true }, { key: "network_qty", title: "Всего в сети", num: true }],
        rows: rows.filter((r) => Number(r.network_qty) > 0).map((r) => ({ ...r })) };
      const k = type === "stock1" ? "navoi_qty" : "esenjan_qty";
      return { title: `Остатки ${type === "stock1" ? "Navoi" : "Esenjan"}`, columns: [
        { key: "category_name", title: "Категория" }, { key: "product_name", title: "Продукт" }, { key: "qty", title: "Остаток", num: true }, { key: "unit_name", title: "Ед." }],
        rows: rows.filter((r) => Number(r[k]) > 0).map((r) => ({ ...r, qty: Number(r[k]) })) };
    }
    if (type === "shortages") {
      let q = sb.from("v_shortages").select("*").gte("business_date", from).lte("business_date", to).order("created_at");
      if (loc) q = q.eq("location_id", Number(loc));
      const { data, error } = await q; if (error) throw error;
      const ST: Record<string, string> = { open: "открыто", settled: "погашено приходом", resolved: "закрыто инвентаризацией" };
      return { title: `Минус-лист за ${period}`, columns: [{ key: "bdate", title: "Смена" }, { key: "loc", title: "Точка" }, { key: "product", title: "Продукт" },
        { key: "qty", title: "Не хватило", num: true }, { key: "open", title: "Ещё открыто", num: true }, { key: "unit", title: "Ед." }, { key: "status", title: "Статус" }],
        rows: (data ?? []).map((s: { business_date: string; location_name: string; product_name: string; qty_initial: number; qty_open: number; unit_name: string; status: string }) => ({
          bdate: s.business_date.split("-").reverse().join("."), loc: s.location_name, product: s.product_name, qty: Number(s.qty_initial), open: Number(s.qty_open), unit: s.unit_name, status: ST[s.status] })) };
    }
    if (type === "receipts") return { title: `Приход за ${period}`, columns: histCols, rows: (await hist({ movements: ["receipt", "initial"] })).map(histRow) };
    if (type === "expenses") return { title: `Расход за ${period}`, columns: histCols, rows: (await hist({ movements: ["expense", "sale", "processing_out"] })).map(histRow) };
    if (type === "product") {
      if (!productId) throw new Error("Выберите продукт");
      return { title: `Движение: ${products.find((p) => p.id === productId)?.name} за ${period}`, columns: histCols, rows: (await hist({ product: productId })).map(histRow) };
    }
    if (type === "staff") {
      const h = await hist({ user: userId || undefined });
      return { title: `История работы ${userId ? users.find((u) => u.id === userId)?.full_name : "сотрудников"} за ${period}`, columns: histCols, rows: h.map(histRow) };
    }
    if (type === "transfers") {
      let q = sb.from("v_transfers").select("*").gte("created_at", almatyDayStartISO(from)).lte("created_at", almatyDayEndISO(to)).order("number");
      if (loc) q = q.or(`from_location_id.eq.${loc},to_location_id.eq.${loc}`);
      const { data, error } = await q; if (error) throw error;
      return { title: `Перемещения за ${period}`, columns: [
        { key: "number", title: "№" }, { key: "date", title: "Дата" }, { key: "route", title: "Маршрут" }, { key: "status", title: "Статус" }, { key: "product", title: "Продукт" },
        { key: "sent", title: "Отправлено", num: true }, { key: "recv", title: "Принято", num: true }, { key: "disc", title: "Расхождение", num: true }, { key: "unit", title: "Ед." },
        { key: "who", title: "Отправил" }, { key: "rwho", title: "Принял" }],
        rows: ((data ?? []) as TransferRow[]).flatMap((t) => t.items.map((i) => ({ number: t.number, date: fmtDateTime(t.created_at), route: `${t.from_name} → ${t.to_name}`, status: STATUS_LABEL[t.status],
          product: i.product_name, sent: Number(i.qty_sent), recv: i.qty_received == null ? null : Number(i.qty_received), disc: i.discrepancy == null ? null : Number(i.discrepancy), unit: i.unit_name,
          who: t.created_by_name, rwho: t.received_by_name ?? "" }))) };
    }
    // инвентаризация и недостачи
    let q = sb.from("inventory_items").select("expected_qty, actual_qty, diff, diff_pct, products(name, units(name)), inventories!inner(created_at, location_id, profiles(full_name))")
      .gte("inventories.created_at", almatyDayStartISO(from)).lte("inventories.created_at", almatyDayEndISO(to));
    if (loc) q = q.eq("inventories.location_id", Number(loc));
    if (type === "diffs") q = q.neq("diff", 0);
    const { data, error } = await q; if (error) throw error;
    type Inv = { expected_qty: number; actual_qty: number; diff: number; diff_pct: number | null; products: { name: string; units: { name: string } }; inventories: { created_at: string; location_id: number; profiles: { full_name: string } } };
    const rows = ((data ?? []) as unknown as Inv[]).map((r) => ({ date: fmtDateTime(r.inventories.created_at), loc: r.inventories.location_id === 1 ? "Navoi" : "Esenjan", product: r.products.name, unit: r.products.units.name,
      expected: Number(r.expected_qty), actual: Number(r.actual_qty), diff: Number(r.diff), pct: r.diff_pct == null ? null : Number(r.diff_pct),
      kind: Number(r.diff) === 0 ? "совпадает" : Number(r.diff) < 0 ? "недостача" : "излишек", who: r.inventories.profiles.full_name }));
    const cols = [{ key: "date", title: "Дата" }, { key: "loc", title: "Точка" }, { key: "product", title: "Продукт" }, { key: "unit", title: "Ед." }, { key: "expected", title: "Расчётный", num: true },
      { key: "actual", title: "Фактический", num: true }, { key: "diff", title: "Разница", num: true }, { key: "pct", title: "%", num: true }, { key: "kind", title: "Итог" }, { key: "who", title: "Провёл" }];
    if (type === "inventory") return { title: `Инвентаризация за ${period}`, columns: cols, rows };
    // + расхождения перемещений
    const { data: tr } = await sb.from("v_transfers").select("*").in("status", ["partial", "discrepancy"]).gte("created_at", almatyDayStartISO(from)).lte("created_at", almatyDayEndISO(to));
    const trRows = ((tr ?? []) as TransferRow[]).flatMap((t) => t.items.filter((i) => Number(i.discrepancy) > 0).map((i) => ({ date: fmtDateTime(t.received_at ?? t.created_at), loc: `${t.from_name} → ${t.to_name} (перемещение №${t.number})`,
      product: i.product_name, unit: i.unit_name, expected: Number(i.qty_sent), actual: Number(i.qty_received), diff: -Number(i.discrepancy), pct: Math.round((-Number(i.discrepancy) / Number(i.qty_sent)) * 10000) / 100, kind: "недостача при перемещении", who: t.received_by_name ?? "" })));
    return { title: `Недостачи и излишки за ${period}`, columns: cols, rows: [...rows, ...trRows] };
  }

  return (
    <div>
      <div className="no-print">
        <PageTitle title="📑 Отчёты" subtitle="Экспорт в Excel, CSV и PDF" />
        <div className="card mb-4 grid gap-3 p-4 sm:grid-cols-3">
          <Field label="Отчёт"><select className="input" value={type} onChange={(e) => { setType(e.target.value as T); setReport(null); }}>{TYPES.map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select></Field>
          {needsPeriod(type) && <>
            <Field label="С даты"><input type="date" className="input" value={from} onChange={(e) => setFrom(e.target.value)} /></Field>
            <Field label="По дату"><input type="date" className="input" value={to} onChange={(e) => setTo(e.target.value)} /></Field>
            <Field label="Точка"><select className="input" value={loc} onChange={(e) => setLoc(e.target.value)}><option value="">Обе точки</option><option value="1">Navoi</option><option value="2">Esenjan</option></select></Field>
          </>}
          {type === "product" && <Field label="Продукт"><select className="input" value={productId} onChange={(e) => setProductId(e.target.value)}><option value="">— выберите —</option>{products.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></Field>}
          {type === "staff" && <Field label="Сотрудник"><select className="input" value={userId} onChange={(e) => setUserId(e.target.value)}><option value="">Все сотрудники</option>{users.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}</select></Field>}
          <div className="flex items-end"><button className="btn-primary w-full" disabled={busy} onClick={build}>{busy ? "Формируем…" : "Сформировать"}</button></div>
        </div>
      </div>
      {busy && <Spinner />}
      {report && (
        <div>
          <div className="no-print mb-3 flex flex-wrap gap-2">
            <button className="btn-secondary" onClick={() => exportXLSX(report)}>⬇ Excel</button>
            <button className="btn-secondary" onClick={() => exportCSV(report)}>⬇ CSV</button>
            <button className="btn-secondary" onClick={exportPDF}>🖨 PDF / печать</button>
          </div>
          <h2 className="mb-1 text-xl font-bold">{report.title}</h2>
          <p className="mb-2 text-xs text-slate-500">Qazaq Balyq · сформирован {new Date().toLocaleString("ru-RU", { timeZone: "Asia/Almaty" })} · строк: {report.rows.length}</p>
          {report.rows.length === 0 ? <Empty text="Нет данных за выбранный период" /> : (
            <div className="card overflow-x-auto">
              <table className="tbl"><thead><tr>{report.columns.map((c) => <th key={c.key} className={c.num ? "text-right" : ""}>{c.title}</th>)}</tr></thead>
                <tbody>{report.rows.map((r, i) => <tr key={i}>{report.columns.map((c) => <td key={c.key} className={c.num ? "text-right tabular-nums" : ""}>{c.num ? fmtNum(r[c.key] as number) : String(r[c.key] ?? "")}</td>)}</tr>)}</tbody></table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
