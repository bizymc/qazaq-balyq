"use client";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { Empty, Spinner } from "./ui";
import { useApp } from "./AppContext";
import { useUndo } from "./useUndo";
import { LOCATIONS, MOVEMENT_LABEL, REASON_LABEL, fmtDate, fmtNum, fmtTime } from "@/lib/format";
import type { HistoryRow } from "@/lib/types";

export type HistoryFilter = { location?: number | ""; movement?: string; userId?: string; productId?: string; q?: string; from?: string; to?: string };
const PAGE = 100;

export function useHistory(f: HistoryFilter) {
  const [rows, setRows] = useState<HistoryRow[] | null>(null);
  const [more, setMore] = useState(false);
  const [tick, setTick] = useState(0);
  const fetchPage = useCallback(async (offset: number) => {
    let q = supabaseBrowser().from("v_history").select("*").order("id", { ascending: false }).range(offset, offset + PAGE - 1);
    if (f.location) q = q.eq("location_id", f.location);
    if (f.movement) q = q.eq("movement", f.movement);
    if (f.userId) q = q.eq("user_id", f.userId);
    if (f.productId) q = q.eq("product_id", f.productId);
    if (f.q) q = q.ilike("product_name", `%${f.q}%`);
    if (f.from) q = q.gte("business_date", f.from);
    if (f.to) q = q.lte("business_date", f.to);
    const { data } = await q;
    return (data ?? []) as HistoryRow[];
  }, [f.location, f.movement, f.userId, f.productId, f.q, f.from, f.to, tick]);
  useEffect(() => {
    let alive = true;
    setRows(null);
    const t = setTimeout(async () => { const d = await fetchPage(0); if (alive) { setRows(d); setMore(d.length === PAGE); } }, 250);
    return () => { alive = false; clearTimeout(t); };
  }, [fetchPage]);
  const loadMore = async () => { const d = await fetchPage(rows?.length ?? 0); setRows([...(rows ?? []), ...d]); setMore(d.length === PAGE); };
  return { rows, more, loadMore, onChanged: () => setTick((t) => t + 1) };
}

export function HistoryFilters({ f, setF, users }: { f: HistoryFilter; setF: (f: HistoryFilter) => void; users?: { id: string; full_name: string }[] }) {
  return (
    <div className="card mb-3 grid gap-2 p-3 sm:grid-cols-3 lg:grid-cols-6 no-print">
      <input className="input" placeholder="🔍 Продукт" value={f.q ?? ""} onChange={(e) => setF({ ...f, q: e.target.value })} />
      <select className="input" value={f.location ?? ""} onChange={(e) => setF({ ...f, location: e.target.value ? Number(e.target.value) : "" })}>
        <option value="">Обе точки</option>
        {LOCATIONS.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
      </select>
      <select className="input" value={f.movement ?? ""} onChange={(e) => setF({ ...f, movement: e.target.value })}>
        <option value="">Все операции</option>
        {Object.entries(MOVEMENT_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      {users && (
        <select className="input" value={f.userId ?? ""} onChange={(e) => setF({ ...f, userId: e.target.value })}>
          <option value="">Все сотрудники</option>
          {users.map((u) => <option key={u.id} value={u.id}>{u.full_name}</option>)}
        </select>
      )}
      <input className="input" type="date" value={f.from ?? ""} onChange={(e) => setF({ ...f, from: e.target.value })} title="С даты" />
      <input className="input" type="date" value={f.to ?? ""} onChange={(e) => setF({ ...f, to: e.target.value })} title="По дату" />
    </div>
  );
}

export function HistoryList({ rows, more, loadMore, showProduct = true, onChanged }: { rows: HistoryRow[] | null; more: boolean; loadMore: () => void; showProduct?: boolean; onChanged?: () => void }) {
  const { profile } = useApp();
  const undo = useUndo(onChanged);
  const canUndo = (r: HistoryRow) => !r.is_reversed && ["receipt", "expense", "initial"].includes(r.op_type) &&
    (profile.role === "owner" || profile.role === "manager" ||
     (profile.role === "worker" && r.user_id === profile.id && Date.now() - new Date(r.created_at).getTime() < 15 * 60 * 1000));
  if (!rows) return <Spinner />;
  if (rows.length === 0) return <Empty text="Операций не найдено" />;
  return (
    <div>
      <div className="card overflow-x-auto">
        <table className="tbl">
          <thead><tr><th>Дата</th><th>Точка</th><th>Операция</th>{showProduct && <th>Продукт</th>}<th className="text-right">Кол-во</th><th>Сотрудник</th><th>Причина / комментарий</th></tr></thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className={r.is_reversed ? "opacity-50 line-through" : ""}>
                <td className="whitespace-nowrap">{fmtDate(r.created_at)}<div className="text-xs text-slate-500">{fmtTime(r.created_at)}{r.business_date && r.business_date !== new Date(r.created_at).toLocaleDateString("sv-SE", { timeZone: "Asia/Almaty" }) ? ` · смена ${r.business_date.split("-").reverse().join(".")}` : ""}</div></td>
                <td>{r.location_name}</td>
                <td className="whitespace-nowrap">{MOVEMENT_LABEL[r.movement] ?? r.movement}</td>
                {showProduct && <td><Link className="hover:underline" href={`/product/${r.product_id}`}>{r.product_name}</Link></td>}
                <td className={`whitespace-nowrap text-right font-semibold tabular-nums ${Number(r.qty) < 0 ? "text-red-700" : "text-emerald-700"}`}>
                  {Number(r.qty) > 0 ? "+" : ""}{fmtNum(r.qty)} {r.unit_name}
                  {r.entered_unit && r.entered_unit !== r.unit_code && <div className="text-xs font-normal text-slate-500">ввод: {fmtNum(r.entered_qty)} {r.entered_unit === "g" ? "г" : r.entered_unit === "ml" ? "мл" : r.entered_unit}</div>}
                </td>
                <td className="whitespace-nowrap">{r.user_name}</td>
                <td className="text-slate-600">
                  {r.reason && <span className="font-medium">{REASON_LABEL[r.reason]}. </span>}
                  {r.supplier && <span>Поставщик: {r.supplier}. </span>}
                  {r.unit_price != null && <span>Цена: {fmtNum(r.unit_price)} ₸. </span>}
                  {r.comment}
                  {r.is_reversed && <span className="badge ml-1 bg-slate-200 text-slate-700 no-underline">отменено</span>}
                  {canUndo(r) && (
                    <button className="btn-secondary btn-sm ml-2 no-print" onClick={() => { if (window.confirm("Отменить эту операцию? Будет создана обратная запись.")) undo(r.operation_id); }}>Отменить</button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {more && <button className="btn-secondary mt-3 w-full no-print" onClick={loadMore}>Показать ещё</button>}
    </div>
  );
}
