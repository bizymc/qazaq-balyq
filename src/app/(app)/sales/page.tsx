"use client";
import { useEffect, useMemo, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useApp } from "@/components/AppContext";
import { useToast } from "@/components/Toast";
import { Field, PageTitle, Segmented } from "@/components/ui";
import { LOCATIONS, errText, fmtMoney, newRequestId } from "@/lib/format";
import { PosImport } from "@/components/PosImport";

type MenuItem = { id: string; name: string; section: string; price: number | null; recipe_confirmed: boolean };

export default function SalesPage() {
  const { profile } = useApp();
  const canImport = profile.role !== "worker";
  const canManual = profile.role === "owner";
  const [tab, setTab] = useState<"pos" | "manual">("pos");
  if (!canImport) return (
    <div className="mx-auto max-w-2xl"><PageTitle title="🧾 Продажи" />
      <div className="card p-5 text-slate-600">Продажи вносятся через отчёт кассы — это делает владелец или семья. Сотруднику здесь ничего делать не нужно.</div></div>
  );
  return (
    <div className="mx-auto max-w-2xl">
      <PageTitle title="🧾 Продажи" subtitle="Отчёт кассы или ручной ввод" />
      {canManual && <div className="mb-4"><Segmented value={tab} onChange={setTab} options={[{ value: "pos", label: "📄 Отчёт кассы" }, { value: "manual", label: "✍️ Вручную" }]} /></div>}
      {tab === "pos" ? <PosImport /> : <ManualSales />}
    </div>
  );
}

function ManualSales() {
  const { location } = useApp();
  const toast = useToast();
  const [loc, setLoc] = useState<number>(location);
  const [items, setItems] = useState<MenuItem[]>([]);
  const [cart, setCart] = useState<Record<string, number>>({});
  const [q, setQ] = useState("");
  const [sec, setSec] = useState("all");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [reqId, setReqId] = useState(newRequestId);
  useEffect(() => { supabaseBrowser().from("menu_items").select("id, name, section, price, recipe_confirmed").eq("is_archived", false).order("section").order("name").then(({ data }) => setItems(data ?? [])); }, []);
  const sections = useMemo(() => Array.from(new Set(items.map((i) => i.section))), [items]);
  const list = items.filter((i) => (sec === "all" || i.section === sec) && (!q || i.name.toLowerCase().includes(q.toLowerCase())));
  const inCart = items.filter((i) => cart[i.id]);
  const total = inCart.reduce((s, i) => s + (i.price ?? 0) * cart[i.id], 0);
  const add = (id: string, d: number) => setCart((c) => { const n = Math.max(0, (c[id] ?? 0) + d); const x = { ...c }; if (n) x[id] = n; else delete x[id]; return x; });

  async function save() {
    if (!inCart.length) return toast("Добавьте позиции", "error");
    setBusy(true);
    const { data, error } = await supabaseBrowser().rpc("sale_register", { p_request_id: reqId, p_location: loc, p_items: inCart.map((i) => ({ menu_item_id: i.id, qty: cart[i.id] })), p_comment: comment || null });
    setBusy(false);
    if (error) return toast(errText(error), "error");
    const skipped = (data?.not_written_off ?? []) as string[];
    toast(skipped.length ? `Продажа сохранена. Без подтверждённой рецептуры (не списано): ${skipped.join(", ")}` : "Продажа сохранена, продукты списаны по рецептурам", skipped.length ? "info" : "ok");
    setCart({}); setComment(""); setReqId(newRequestId());
  }

  return (
    <div>
      <div className="card space-y-3 p-4">
        <Segmented value={loc} onChange={setLoc} options={LOCATIONS.map((l) => ({ value: l.id, label: l.name }))} />
        <input className="input" placeholder="🔍 Блюдо" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
          <button className={sec === "all" ? "chip-on" : "chip-off"} onClick={() => setSec("all")}>Все</button>
          {sections.map((s) => <button key={s} className={sec === s ? "chip-on" : "chip-off"} onClick={() => setSec(s)}>{s}</button>)}
        </div>
        <div className="max-h-96 overflow-y-auto rounded-xl border">
          {list.map((i) => (
            <div key={i.id} className="flex items-center gap-2 border-b px-3 py-2 last:border-0">
              <div className="flex-1"><div className="font-medium">{i.name}</div><div className="text-xs text-slate-500">{fmtMoney(i.price)}{!i.recipe_confirmed && " · рецептура не подтверждена"}</div></div>
              {cart[i.id] ? <><button className="btn-secondary btn-sm h-10 w-10" onClick={() => add(i.id, -1)}>−</button><b className="w-6 text-center">{cart[i.id]}</b></> : null}
              <button className="btn-primary btn-sm h-10 w-10" onClick={() => add(i.id, 1)}>+</button>
            </div>
          ))}
        </div>
        {inCart.length > 0 && (
          <div className="rounded-xl bg-slate-50 p-3 text-sm">
            {inCart.map((i) => <div key={i.id} className="flex justify-between"><span>{i.name} × {cart[i.id]}</span><span>{fmtMoney((i.price ?? 0) * cart[i.id])}</span></div>)}
            <div className="mt-1 flex justify-between border-t pt-1 font-bold"><span>Итого</span><span>{fmtMoney(total)}</span></div>
          </div>
        )}
        <Field label="Комментарий (№ чека и т.п.)"><input className="input" value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
        <button className="btn-primary w-full text-lg" disabled={busy || !inCart.length} onClick={save}>{busy ? "Сохраняем…" : "Зарегистрировать продажу"}</button>
      </div>
    </div>
  );
}
