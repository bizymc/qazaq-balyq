"use client";
import Link from "next/link";
import { useMemo, useState } from "react";
import { useApp } from "@/components/AppContext";
import { useStock } from "@/components/useStock";
import { Empty, PageTitle, Spinner } from "@/components/ui";
import { fmtNum } from "@/lib/format";

export default function StockPage() {
  const { location } = useApp();
  const { rows, loading } = useStock({ live: true });
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("all");
  const [hideZero, setHideZero] = useState(true);
  const cats = useMemo(() => Array.from(new Set(rows.map((r) => r.category_name))), [rows]);
  const list = rows.filter((r) => (cat === "all" || r.category_name === cat)
    && (!q || r.product_name.toLowerCase().includes(q.toLowerCase()))
    && (!hideZero || r.network_qty > 0));
  return (
    <div>
      <PageTitle title="📦 Остатки" subtitle="Обновляются автоматически" />
      <div className="mb-3 space-y-2">
        <input className="input" placeholder="🔍 Поиск продукта" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
          <button className={cat === "all" ? "chip-on" : "chip-off"} onClick={() => setCat("all")}>Все</button>
          {cats.map((c) => <button key={c} className={cat === c ? "chip-on" : "chip-off"} onClick={() => setCat(c)}>{c}</button>)}
        </div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={hideZero} onChange={(e) => setHideZero(e.target.checked)} /> Скрыть нулевые</label>
      </div>
      {loading ? <Spinner /> : list.length === 0 ? <Empty text="Нет продуктов с остатком" /> : (
        <div className="card overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>Продукт</th><th className={`text-right ${location === 1 ? "text-brand-700" : ""}`}>Navoi</th><th className={`text-right ${location === 2 ? "text-brand-700" : ""}`}>Esenjan</th><th className="text-right">В пути</th><th className="text-right">Всего</th></tr></thead>
            <tbody>
              {list.map((r) => {
                const low = r.min_stock > 0 && r.on_hand_qty < r.min_stock;
                return (
                  <tr key={r.product_id} className={low ? "bg-red-50" : ""}>
                    <td><Link href={`/product/${r.product_id}`} className="font-medium text-slate-900 underline-offset-2 hover:underline">{r.product_name}</Link>
                      <div className="text-xs text-slate-500">{r.category_name} · {r.unit_name}{low ? " · ниже минимума" : ""}</div></td>
                    <td className={`text-right tabular-nums ${location === 1 ? "font-bold" : ""}`}>{fmtNum(r.navoi_qty)}</td>
                    <td className={`text-right tabular-nums ${location === 2 ? "font-bold" : ""}`}>{fmtNum(r.esenjan_qty)}</td>
                    <td className="text-right tabular-nums text-amber-700">{r.in_transit_qty ? fmtNum(r.in_transit_qty) : ""}</td>
                    <td className="text-right tabular-nums font-semibold">{fmtNum(r.network_qty)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
