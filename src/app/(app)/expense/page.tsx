"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useApp } from "@/components/AppContext";
import { useToast } from "@/components/Toast";
import { useStock, qtyAt } from "@/components/useStock";
import { ProductPicker } from "@/components/ProductPicker";
import { QtyInput } from "@/components/QtyInput";
import { Field, PageTitle, Segmented } from "@/components/ui";
import { LOCATIONS, REASON_LABEL, UNITS, errText, fmtQty, newRequestId, parseNum, toBase } from "@/lib/format";
import type { ProductRow } from "@/lib/types";

const REASONS = ["cooking", "spoilage", "writeoff", "other"] as const;

export default function ExpensePage() {
  const { location } = useApp();
  const toast = useToast();
  const { rows, reload } = useStock();
  const [loc, setLoc] = useState<number>(location);
  const [product, setProduct] = useState<ProductRow | null>(null);
  const [qty, setQty] = useState("");
  const [unit, setUnit] = useState("kg");
  const [reason, setReason] = useState<(typeof REASONS)[number]>("cooking");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [reqId, setReqId] = useState(newRequestId);

  const pick = (p: ProductRow | null) => { setProduct(p); if (p) setUnit(p.unit_code); };
  const n = parseNum(qty);
  const over = product && n > 0 && toBase(n, unit, product.unit_code) > qtyAt(product, loc) + 1e-9;

  async function save() {
    if (!product) return toast("Выберите продукт", "error");
    if (!(n > 0)) return toast("Введите количество больше нуля", "error");
    if (reason === "other" && !comment.trim()) return toast("Для «Другое» напишите комментарий", "error");
    setBusy(true);
    const { error } = await supabaseBrowser().rpc("op_expense", {
      p_request_id: reqId, p_location: loc, p_product: product.product_id, p_qty: n, p_unit: unit,
      p_reason: reason, p_comment: comment || null,
    });
    setBusy(false);
    if (error) return toast(errText(error), "error");
    toast(`Расход сохранён: ${product.product_name} −${fmtQty(n, UNITS[unit].name)}`);
    setReqId(newRequestId()); setProduct(null); setQty(""); setComment("");
    reload();
  }

  return (
    <div className="mx-auto max-w-xl">
      <PageTitle title="📤 Расход" subtitle="Списание с точки" />
      <div className="card space-y-4 p-4">
        <Field label="Торговая точка">
          <Segmented value={loc} onChange={setLoc} options={LOCATIONS.map((l) => ({ value: l.id, label: l.name }))} />
        </Field>
        <ProductPicker rows={rows} location={loc} value={product} onChange={pick} onlyInStock />
        {product && (
          <>
            <QtyInput baseUnit={product.unit_code} qty={qty} unit={unit} onQty={setQty} onUnit={setUnit} />
            {over && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">На точке только {fmtQty(qtyAt(product, loc), product.unit_name)} — больше списать нельзя.</p>}
            <Field label="Причина">
              <div className="grid grid-cols-2 gap-2">
                {REASONS.map((r) => (
                  <button type="button" key={r} onClick={() => setReason(r)}
                    className={`h-12 rounded-xl border font-semibold ${reason === r ? "bg-cocoa-900 border-cocoa-900 text-white" : "bg-white border-slate-300"}`}>{REASON_LABEL[r]}</button>
                ))}
              </div>
            </Field>
            <Field label={reason === "other" ? "Комментарий (обязательно)" : "Комментарий"}>
              <input className="input" value={comment} onChange={(e) => setComment(e.target.value)} />
            </Field>
            <button className="btn-primary w-full text-lg" disabled={busy || !!over} onClick={save}>{busy ? "Сохраняем…" : "Списать"}</button>
          </>
        )}
      </div>
    </div>
  );
}
