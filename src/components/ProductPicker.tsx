"use client";
import { useMemo, useState } from "react";
import type { ProductRow } from "@/lib/types";
import { fmtQty } from "@/lib/format";
import { qtyAt } from "./useStock";

export function ProductPicker({ rows, location, value, onChange, onlyInStock = false, label = "Продукт" }: {
  rows: ProductRow[]; location: number; value: ProductRow | null; onChange: (p: ProductRow | null) => void;
  onlyInStock?: boolean; label?: string;
}) {
  const [q, setQ] = useState("");
  const [cat, setCat] = useState<string>("all");
  const cats = useMemo(() => Array.from(new Set(rows.map((r) => r.category_name))), [rows]);
  const list = useMemo(() => {
    const s = q.trim().toLowerCase();
    return rows.filter((r) =>
      (cat === "all" || r.category_name === cat) &&
      (!s || r.product_name.toLowerCase().includes(s)) &&
      (!onlyInStock || qtyAt(r, location) > 0));
  }, [rows, q, cat, onlyInStock, location]);

  if (value) {
    return (
      <div>
        <span className="label">{label}</span>
        <div className="flex items-center justify-between gap-3 rounded-xl border-2 border-brand-500 bg-brand-50 px-4 py-3">
          <div>
            <div className="text-lg font-semibold">{value.product_name}</div>
            <div className="text-sm text-slate-600">{value.category_name} · сейчас на точке: {fmtQty(qtyAt(value, location), value.unit_name)}</div>
          </div>
          <button type="button" className="btn-secondary btn-sm" onClick={() => onChange(null)}>Изменить</button>
        </div>
      </div>
    );
  }

  return (
    <div>
      <span className="label">{label}</span>
      <input className="input" placeholder="🔍 Поиск: сазан, картофель…" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="-mx-1 mt-2 flex gap-2 overflow-x-auto px-1 pb-1">
        <button type="button" className={cat === "all" ? "chip-on" : "chip-off"} onClick={() => setCat("all")}>Все</button>
        {cats.map((c) => (
          <button type="button" key={c} className={cat === c ? "chip-on" : "chip-off"} onClick={() => setCat(c)}>{c}</button>
        ))}
      </div>
      <div className="mt-2 max-h-80 overflow-y-auto rounded-xl border border-slate-200 bg-white">
        {list.length === 0 && <div className="p-4 text-center text-slate-500">Ничего не найдено</div>}
        {list.map((r) => (
          <button type="button" key={r.product_id} onClick={() => { onChange(r); setQ(""); }}
            className="flex w-full items-center justify-between gap-2 border-b border-slate-100 px-4 py-3 text-left last:border-0 active:bg-brand-50">
            <span className="font-medium">{r.product_name}</span>
            <span className="shrink-0 text-sm text-slate-500">{fmtQty(qtyAt(r, location), r.unit_name)}</span>
          </button>
        ))}
      </div>
    </div>
  );
}
