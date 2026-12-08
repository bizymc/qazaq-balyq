"use client";
import { useCallback, useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import type { ProductRow } from "@/lib/types";

/** Каталог с остатками по обеим точкам. live=true — обновление в реальном времени */
export function useStock(opts: { includeArchived?: boolean; live?: boolean } = {}) {
  const [rows, setRows] = useState<ProductRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(async () => {
    const sb = supabaseBrowser();
    let q = sb.from("v_stock").select("*").order("sort_order").order("product_name");
    if (!opts.includeArchived) q = q.eq("is_archived", false);
    const { data, error } = await q;
    if (error) setError(error.message);
    else setRows((data ?? []).map((r: ProductRow) => ({
      ...r,
      navoi_qty: Number(r.navoi_qty), esenjan_qty: Number(r.esenjan_qty), on_hand_qty: Number(r.on_hand_qty),
      in_transit_qty: Number(r.in_transit_qty), network_qty: Number(r.network_qty), min_stock: Number(r.min_stock),
    })));
    setLoading(false);
  }, [opts.includeArchived]);

  useEffect(() => {
    load();
    if (!opts.live) return;
    const sb = supabaseBrowser();
    let t: ReturnType<typeof setTimeout> | undefined;
    const ch = sb.channel("stock-live")
      .on("postgres_changes", { event: "*", schema: "public", table: "stock_balances" }, () => {
        clearTimeout(t); t = setTimeout(load, 400);
      })
      .on("postgres_changes", { event: "*", schema: "public", table: "transfers" }, () => {
        clearTimeout(t); t = setTimeout(load, 400);
      })
      .subscribe();
    return () => { clearTimeout(t); sb.removeChannel(ch); };
  }, [load, opts.live]);

  return { rows, loading, error, reload: load };
}

export const qtyAt = (r: ProductRow, loc: number) => (loc === 1 ? r.navoi_qty : r.esenjan_qty);
