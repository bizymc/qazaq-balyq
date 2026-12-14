"use client";
import { useCallback, useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useApp } from "@/components/AppContext";
import { useToast } from "@/components/Toast";
import { useStock, qtyAt } from "@/components/useStock";
import { ProductPicker } from "@/components/ProductPicker";
import { CurrentLocation, Field, PageTitle } from "@/components/ui";
import { LOCATIONS, errText, fmtDateTime, fmtNum, locName, newRequestId, parseNum } from "@/lib/format";
import type { ProductRow } from "@/lib/types";

type Proc = { id: string; created_at: string; location_id: number; source_qty: number; cleaned_qty: number | null; output_qty: number; loss_qty: number; yield_pct: number;
  src: { name: string }; out: { name: string }; who: { full_name: string } };

export default function ProcessingPage() {
  const { location } = useApp();
  const toast = useToast();
  const { rows, reload } = useStock();
  const loc = location;
  const [recipeProducts, setRecipeProducts] = useState<Set<string>>(new Set());
  const [src, setSrc] = useState<ProductRow | null>(null);
  const [out, setOut] = useState<ProductRow | null>(null);
  const [sq, setSq] = useState(""); const [cq, setCq] = useState(""); const [oq, setOq] = useState("");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [reqId, setReqId] = useState(newRequestId);
  const [hist, setHist] = useState<Proc[]>([]);
  const loadHist = useCallback(() => {
    supabaseBrowser().from("processings").select("*, src:products!processings_source_product_id_fkey(name), out:products!processings_output_product_id_fkey(name), who:profiles!processings_created_by_fkey(full_name)")
      .order("created_at", { ascending: false }).limit(20).then(({ data }) => setHist((data ?? []) as Proc[]));
  }, []);
  useEffect(() => { loadHist(); }, [loadHist]);
  useEffect(() => {
    supabaseBrowser().from("recipe_lines").select("product_id, menu_items!inner(recipe_confirmed)").eq("menu_items.recipe_confirmed", true)
      .then(({ data }) => setRecipeProducts(new Set((data ?? []).map((d: { product_id: string }) => d.product_id))));
  }, []);

  const s = parseNum(sq), c = cq ? parseNum(cq) : null, o = parseNum(oq);
  const valid = s > 0 && o > 0 && o <= s && (c == null || (c <= s && o <= c));
  async function save() {
    if (!src || !out) return toast("Выберите сырьё и готовый продукт", "error");
    if (!valid) return toast("Проверьте веса: исходный ≥ после очистки ≥ после обработки", "error");
    setBusy(true);
    const { error } = await supabaseBrowser().rpc("processing_register", { p_request_id: reqId, p_location: loc, p_source: src.product_id, p_source_qty: s, p_cleaned_qty: c, p_output: out.product_id, p_output_qty: o, p_comment: comment || null });
    setBusy(false);
    if (error) return toast(errText(error), "error");
    toast(`Обработка записана: выход ${((o / s) * 100).toFixed(1)}%, потери ${fmtNum(s - o)} ${src.unit_name}`);
    setReqId(newRequestId()); setSq(""); setCq(""); setOq(""); setComment(""); reload(); loadHist();
  }

  return (
    <div className="mx-auto max-w-2xl">
      <PageTitle title="🔪 Обработка сырья" subtitle="Сырьё списывается, готовый продукт поступает" />
      <div className="card space-y-4 p-4">
        <CurrentLocation name={locName(loc)} />
        <ProductPicker rows={rows.filter((r) => r.kind !== "goods")} location={loc} value={src} onChange={setSrc} onlyInStock label="Сырьё (что обрабатываем)" />
        <ProductPicker rows={rows.filter((r) => r.product_id !== src?.product_id && (!src || r.unit_code === src.unit_code))} location={loc} value={out} onChange={setOut} label="Готовый продукт (что получаем)" />
        {src && recipeProducts.has(src.product_id) && (
          <p className="rounded-xl bg-red-50 p-3 text-sm text-red-800"><b>Внимание:</b> «{src.product_name}» уже списывается по продажам (рецептуры в сыром весе). Если провести обработку, продукт спишется дважды. Для рыбы, которая продаётся по весу, обработку не используйте.</p>
        )}
        {!out && <p className="text-xs text-slate-500">Нет нужного продукта (например, «Сазан очищенный»)? Владелец добавляет его в «Все продукты» с типом «Обработанный».</p>}
        <div className="grid grid-cols-3 gap-2">
          <Field label={`Исходный вес${src ? ", " + src.unit_name : ""}`}><input className="input" inputMode="decimal" value={sq} onChange={(e) => setSq(e.target.value)} /></Field>
          <Field label="После очистки"><input className="input" inputMode="decimal" value={cq} onChange={(e) => setCq(e.target.value)} placeholder="необяз." /></Field>
          <Field label="После обработки"><input className="input" inputMode="decimal" value={oq} onChange={(e) => setOq(e.target.value)} /></Field>
        </div>
        {s > 0 && o > 0 && (
          <div className={`grid grid-cols-2 gap-2 rounded-xl p-3 ${valid ? "bg-slate-50" : "bg-red-50"}`}>
            <div><div className="text-xs text-slate-500">Потери</div><div className="text-xl font-bold">{fmtNum(s - o)} {src?.unit_name}</div></div>
            <div><div className="text-xs text-slate-500">Процент выхода</div><div className="text-xl font-bold">{((o / s) * 100).toFixed(1)}%</div></div>
          </div>
        )}
        {src && s > qtyAt(src, loc) && <p className="text-sm text-red-700">На точке только {fmtNum(qtyAt(src, loc))} {src.unit_name} сырья.</p>}
        <Field label="Комментарий"><input className="input" value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
        <button className="btn-primary w-full text-lg" disabled={busy} onClick={save}>{busy ? "Сохраняем…" : "Записать обработку"}</button>
      </div>
      <h2 className="mb-2 mt-6 font-bold">Последние обработки</h2>
      <div className="card overflow-x-auto">
        <table className="tbl"><thead><tr><th>Дата</th><th>Точка</th><th>Сырьё → продукт</th><th className="text-right">Исх.</th><th className="text-right">Очистка</th><th className="text-right">Выход</th><th className="text-right">Потери</th><th className="text-right">%</th></tr></thead>
          <tbody>{hist.map((h) => (
            <tr key={h.id}><td className="whitespace-nowrap">{fmtDateTime(h.created_at)}<div className="text-xs text-slate-500">{h.who?.full_name}</div></td><td>{LOCATIONS.find((l) => l.id === h.location_id)?.name}</td>
              <td>{h.src?.name} → {h.out?.name}</td><td className="text-right">{fmtNum(h.source_qty)}</td><td className="text-right">{fmtNum(h.cleaned_qty)}</td><td className="text-right">{fmtNum(h.output_qty)}</td>
              <td className="text-right text-red-700">{fmtNum(h.loss_qty)}</td><td className="text-right font-semibold">{fmtNum(h.yield_pct)}</td></tr>))}
          </tbody></table>
      </div>
    </div>
  );
}
