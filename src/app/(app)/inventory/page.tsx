"use client";
import { useEffect, useMemo, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useApp } from "@/components/AppContext";
import { useToast } from "@/components/Toast";
import { useStock, qtyAt } from "@/components/useStock";
import { Empty, Field, PageTitle, Segmented, Spinner } from "@/components/ui";
import { LOCATIONS, errText, fmtNum, locName, newRequestId, parseNum } from "@/lib/format";

export default function InventoryPage() {
  const { profile, location } = useApp();
  const toast = useToast();
  const { rows, loading, reload } = useStock();
  const [loc, setLoc] = useState<number>(location);
  const [cat, setCat] = useState("all");
  const [onlyStock, setOnlyStock] = useState(true);
  const [q, setQ] = useState("");
  const [actual, setActual] = useState<Record<string, string>>({});
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [reqId, setReqId] = useState(newRequestId);
  const draftKey = `qb_inv_draft_${loc}`;

  // черновик сохраняется на телефоне, чтобы пересчёт не потерялся
  useEffect(() => { try { setActual(JSON.parse(localStorage.getItem(draftKey) || "{}")); } catch { setActual({}); } }, [draftKey]);
  useEffect(() => { try { localStorage.setItem(draftKey, JSON.stringify(actual)); } catch {} }, [actual, draftKey]);

  const allowed = profile.role !== "worker" || profile.can_inventory;
  const cats = useMemo(() => Array.from(new Set(rows.map((r) => r.category_name))), [rows]);
  const list = rows.filter((r) => (cat === "all" || r.category_name === cat)
    && (!onlyStock || qtyAt(r, loc) > 0 || actual[r.product_id] !== undefined)
    && (!q || r.product_name.toLowerCase().includes(q.toLowerCase())));
  const filled = rows.filter((r) => actual[r.product_id] !== undefined && actual[r.product_id] !== "");

  async function confirm() {
    if (filled.length === 0) return toast("Введите фактический остаток хотя бы по одному продукту", "error");
    const items = filled.map((r) => ({ product_id: r.product_id, actual_qty: parseNum(actual[r.product_id]) }));
    if (items.some((i) => !(i.actual_qty >= 0))) return toast("Проверьте введённые числа", "error");
    const shortage = filled.filter((r) => parseNum(actual[r.product_id]) < qtyAt(r, loc)).length;
    if (!window.confirm(`Подтвердить инвентаризацию ${locName(loc)}?\nПозиций: ${items.length}, из них с недостачей: ${shortage}.\nОстатки будут приведены к факту отдельной корректирующей операцией.`)) return;
    setBusy(true);
    const { error } = await supabaseBrowser().rpc("inventory_confirm", { p_request_id: reqId, p_location: loc, p_items: items, p_comment: comment || null });
    setBusy(false);
    if (error) return toast(errText(error), "error");
    toast("Инвентаризация проведена"); setActual({}); localStorage.removeItem(draftKey); setReqId(newRequestId()); setComment(""); reload();
  }

  if (!allowed) return (<div><PageTitle title="📋 Инвентаризация" /><Empty text="Инвентаризация вам не разрешена. Попросите владельца включить разрешение в разделе «Сотрудники»." /></div>);

  return (
    <div>
      <PageTitle title="📋 Инвентаризация" subtitle="Пересчитайте продукты и введите факт" />
      <div className="card mb-3 space-y-3 p-4">
        <Segmented value={loc} onChange={setLoc} options={LOCATIONS.map((l) => ({ value: l.id, label: l.name }))} />
        <input className="input" placeholder="🔍 Поиск продукта" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
          <button className={cat === "all" ? "chip-on" : "chip-off"} onClick={() => setCat("all")}>Все</button>
          {cats.map((c) => <button key={c} className={cat === c ? "chip-on" : "chip-off"} onClick={() => setCat(c)}>{c}</button>)}
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={onlyStock} onChange={(e) => setOnlyStock(e.target.checked)} /> Только продукты с остатком</label>
      </div>
      {loading ? <Spinner /> : list.length === 0 ? <Empty text="Нет продуктов по фильтру" /> : (
        <div className="card overflow-hidden">
          <div className="grid grid-cols-[1fr_5rem_6.5rem_5.5rem] gap-2 border-b bg-slate-50 px-3 py-2 text-xs font-medium text-slate-500">
            <span>Продукт</span><span className="text-right">Расчёт</span><span className="text-right">Факт</span><span className="text-right">Разница</span>
          </div>
          {list.map((r) => {
            const exp = qtyAt(r, loc);
            const v = actual[r.product_id];
            const has = v !== undefined && v !== "";
            const a = parseNum(v ?? "");
            const diff = has ? a - exp : null;
            const pct = diff != null && exp > 0 ? (diff / exp) * 100 : null;
            const color = diff == null ? "" : Math.abs(diff) < 0.0005 ? "bg-emerald-50" : diff < 0 ? "bg-red-50" : "bg-amber-50";
            return (
              <div key={r.product_id} className={`grid grid-cols-[1fr_5rem_6.5rem_5.5rem] items-center gap-2 border-b border-slate-100 px-3 py-2 ${color}`}>
                <div className="min-w-0"><div className="truncate font-medium">{r.product_name}</div><div className="text-xs text-slate-500">{r.unit_name}</div></div>
                <div className="text-right tabular-nums">{fmtNum(exp)}</div>
                <input className="input h-11 text-right" inputMode="decimal" placeholder="—" value={v ?? ""}
                  onChange={(e) => setActual({ ...actual, [r.product_id]: e.target.value.replace(/[^\d.,]/g, "") })} />
                <div className={`text-right text-sm tabular-nums font-semibold ${diff == null ? "" : Math.abs(diff) < 0.0005 ? "text-emerald-700" : diff < 0 ? "text-red-700" : "text-amber-700"}`}>
                  {diff == null ? "" : Math.abs(diff) < 0.0005 ? "✓" : (diff > 0 ? "+" : "") + fmtNum(diff)}
                  {pct != null && Math.abs(diff!) >= 0.0005 && <div className="text-xs font-normal">{pct > 0 ? "+" : ""}{pct.toFixed(1)}%</div>}
                </div>
              </div>
            );
          })}
        </div>
      )}
      <div className="mt-3 flex gap-3 text-xs"><span className="badge bg-emerald-100 text-emerald-800">совпадает</span><span className="badge bg-red-100 text-red-800">недостача</span><span className="badge bg-amber-100 text-amber-800">излишек</span></div>
      <div className="card sticky bottom-3 mt-4 space-y-2 p-4">
        <Field label="Комментарий"><input className="input" value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
        <button className="btn-primary w-full text-lg" disabled={busy || filled.length === 0} onClick={confirm}>
          {busy ? "Проводим…" : `Подтвердить инвентаризацию (${filled.length})`}
        </button>
        {filled.length > 0 && <button className="w-full text-sm text-slate-500" onClick={() => setActual({})}>Очистить введённое</button>}
      </div>
    </div>
  );
}
