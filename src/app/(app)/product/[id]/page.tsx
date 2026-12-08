"use client";
import { use, useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { HistoryFilters, HistoryList, useHistory, type HistoryFilter } from "@/components/History";
import { PageTitle } from "@/components/ui";
import { fmtNum } from "@/lib/format";
import type { ProductRow } from "@/lib/types";

export default function ProductPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = use(params);
  const [p, setP] = useState<ProductRow | null>(null);
  const [f, setF] = useState<HistoryFilter>({ productId: id });
  useEffect(() => { supabaseBrowser().from("v_stock").select("*").eq("product_id", id).maybeSingle().then(({ data }) => setP(data)); }, [id]);
  const h = useHistory({ ...f, productId: id });
  return (
    <div>
      <PageTitle title={p?.product_name ?? "Продукт"} subtitle={p ? `${p.category_name} · движение продукта` : ""} back="/stock" />
      {p && (
        <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
          {[["Navoi", p.navoi_qty], ["Esenjan", p.esenjan_qty], ["В пути", p.in_transit_qty], ["Всего в сети", p.network_qty]].map(([l, v]) => (
            <div key={l as string} className="card p-3"><div className="text-xs text-slate-500">{l}</div><div className="text-xl font-bold">{fmtNum(v as number)} <span className="text-sm font-normal">{p.unit_name}</span></div></div>
          ))}
        </div>
      )}
      <HistoryFilters f={f} setF={setF} />
      <HistoryList {...h} showProduct={false} />
    </div>
  );
}
