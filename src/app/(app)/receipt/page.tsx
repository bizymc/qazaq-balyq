"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useApp } from "@/components/AppContext";
import { useToast } from "@/components/Toast";
import { useStock } from "@/components/useStock";
import { ProductPicker } from "@/components/ProductPicker";
import { QtyInput } from "@/components/QtyInput";
import { Field, PageTitle, Segmented } from "@/components/ui";
import { LOCATIONS, UNITS, errText, fmtQty, newRequestId, parseNum } from "@/lib/format";
import type { ProductRow } from "@/lib/types";

export default function ReceiptPage() {
  const { location } = useApp();
  const toast = useToast();
  const { rows, reload } = useStock();
  const [loc, setLoc] = useState<number>(location);
  const [product, setProduct] = useState<ProductRow | null>(null);
  const [qty, setQty] = useState("");
  const [unit, setUnit] = useState("kg");
  const [price, setPrice] = useState("");
  const [supplier, setSupplier] = useState("");
  const [comment, setComment] = useState("");
  const [more, setMore] = useState(false);
  const [busy, setBusy] = useState(false);
  const [reqId, setReqId] = useState(newRequestId);

  const pick = (p: ProductRow | null) => { setProduct(p); if (p) setUnit(p.unit_code); };

  async function save() {
    const n = parseNum(qty);
    if (!product) return toast("Выберите продукт", "error");
    if (!(n > 0)) return toast("Введите количество больше нуля", "error");
    setBusy(true);
    const { error } = await supabaseBrowser().rpc("op_receipt", {
      p_request_id: reqId, p_location: loc, p_product: product.product_id, p_qty: n, p_unit: unit,
      p_price: price ? parseNum(price) : null, p_supplier: supplier || null, p_comment: comment || null,
    });
    setBusy(false);
    if (error) return toast(errText(error), "error");
    toast(`Приход сохранён: ${product.product_name} +${fmtQty(n, UNITS[unit].name)} → ${LOCATIONS.find((l) => l.id === loc)?.name}`);
    setReqId(newRequestId()); setProduct(null); setQty(""); setPrice(""); setComment("");
    reload();
  }

  return (
    <div className="mx-auto max-w-xl">
      <PageTitle title="📥 Приход" subtitle="Товар поступил на точку" />
      <div className="card space-y-4 p-4">
        <Field label="Торговая точка">
          <Segmented value={loc} onChange={setLoc} options={LOCATIONS.map((l) => ({ value: l.id, label: l.name }))} />
        </Field>
        <ProductPicker rows={rows} location={loc} value={product} onChange={pick} />
        {product && (
          <>
            <QtyInput baseUnit={product.unit_code} qty={qty} unit={unit} onQty={setQty} onUnit={setUnit} />
            {!more ? (
              <button type="button" className="text-sm font-medium text-brand-700" onClick={() => setMore(true)}>+ Цена, поставщик, комментарий</button>
            ) : (
              <div className="grid gap-3 sm:grid-cols-2">
                <Field label={`Цена закупки за 1 ${UNITS[unit].name}, ₸`}>
                  <input className="input" inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
                </Field>
                <Field label="Поставщик"><input className="input" value={supplier} onChange={(e) => setSupplier(e.target.value)} /></Field>
                <div className="sm:col-span-2"><Field label="Комментарий"><input className="input" value={comment} onChange={(e) => setComment(e.target.value)} /></Field></div>
              </div>
            )}
            <button className="btn-primary w-full text-lg" disabled={busy} onClick={save}>{busy ? "Сохраняем…" : "Сохранить приход"}</button>
          </>
        )}
      </div>
    </div>
  );
}
