"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useApp } from "@/components/AppContext";
import { useToast } from "@/components/Toast";
import { useStock, qtyAt } from "@/components/useStock";
import { useUndo } from "@/components/useUndo";
import { ProductPicker } from "@/components/ProductPicker";
import { QtyInput } from "@/components/QtyInput";
import { CurrentLocation, Field, PageTitle } from "@/components/ui";
import { REASON_LABEL, UNITS, errText, fmtQty, locName, newRequestId, parseNum, toBase } from "@/lib/format";
import type { ProductRow } from "@/lib/types";

const REASONS = ["cooking", "spoilage", "writeoff", "other"] as const;
type Reason = (typeof REASONS)[number];

export default function ExpensePage() {
  const { location } = useApp();
  const toast = useToast();
  const { rows, reload } = useStock();
  const undo = useUndo(reload);
  const [product, setProduct] = useState<ProductRow | null>(null);
  const [qty, setQty] = useState("");
  const [unit, setUnit] = useState("kg");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [reqId, setReqId] = useState(newRequestId);

  const pick = (p: ProductRow | null) => { setProduct(p); if (p) setUnit(p.unit_code); };
  const n = parseNum(qty);
  const over = product && n > 0 && toBase(n, unit, product.unit_code) > qtyAt(product, location) + 1e-9;

  async function save(reason: Reason) {
    if (!product) return toast("Выберите продукт", "error");
    if (!(n > 0)) return toast("Введите количество больше нуля", "error");
    if (reason === "other" && !comment.trim()) return toast("Для «Другое» сначала напишите комментарий", "error");
    setBusy(true);
    const { data: opId, error } = await supabaseBrowser().rpc("op_expense", {
      p_request_id: reqId, p_location: location, p_product: product.product_id, p_qty: n, p_unit: unit,
      p_reason: reason, p_comment: comment || null,
    });
    setBusy(false);
    if (error) return toast(errText(error), "error");
    toast(`${REASON_LABEL[reason]}: ${product.product_name} −${fmtQty(n, UNITS[unit].name)}`, "ok", { label: "Отменить", onClick: () => undo(opId as string) });
    setReqId(newRequestId()); setProduct(null); setQty(""); setComment("");
    reload();
  }

  return (
    <div className="mx-auto max-w-xl">
      <PageTitle title="📤 Расход" subtitle="Списание с точки" />
      <div className="card space-y-4 p-4">
        <CurrentLocation name={locName(location)} />
        <ProductPicker rows={rows} location={location} value={product} onChange={pick} onlyInStock />
        {product && (
          <>
            <QtyInput baseUnit={product.unit_code} qty={qty} unit={unit} onQty={setQty} onUnit={setUnit} />
            {over && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">На точке только {fmtQty(qtyAt(product, location), product.unit_name)} — больше списать нельзя.</p>}
            <Field label="Комментарий (для «Другое» — обязательно)">
              <input className="input" value={comment} onChange={(e) => setComment(e.target.value)} />
            </Field>
            <div>
              <span className="label">Нажмите причину — расход сохранится</span>
              <div className="grid grid-cols-2 gap-2">
                {REASONS.map((r) => (
                  <button type="button" key={r} disabled={busy || !!over} onClick={() => save(r)}
                    className={`h-14 rounded-xl border-2 text-base font-bold disabled:opacity-50 ${r === "spoilage" || r === "writeoff" ? "border-red-300 bg-red-50 text-red-800" : "border-cocoa-900 bg-white text-cocoa-900"}`}>
                    Списать: {REASON_LABEL[r].toLowerCase()}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
