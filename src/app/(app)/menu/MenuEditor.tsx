"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useToast } from "@/components/Toast";
import { useStock } from "@/components/useStock";
import { Field, PageTitle, Spinner } from "@/components/ui";
import { UNITS, compatibleUnits, errText, fmtMoney, fmtNum, parseNum } from "@/lib/format";

type MenuItem = { id: string; name: string; section: string; is_set: boolean; price: number | null; recipe_confirmed: boolean; note: string | null; is_archived: boolean };
type Line = { product_id: string; qty: string; unit: string };
type Comp = { component_id: string; qty: string };

export default function MenuEditor() {
  const toast = useToast();
  const { rows: products } = useStock();
  const [items, setItems] = useState<MenuItem[] | null>(null);
  const [filter, setFilter] = useState<"all" | "draft" | "ok">("all");
  const [q, setQ] = useState("");
  const [sel, setSel] = useState<MenuItem | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [comps, setComps] = useState<Comp[]>([]);
  const [confirmed, setConfirmed] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data } = await supabaseBrowser().from("menu_items").select("*").order("section").order("name");
    setItems((data ?? []) as MenuItem[]);
  }, []);
  useEffect(() => { load(); }, [load]);

  async function open(m: MenuItem | null) {
    const blank: MenuItem = { id: "", name: "", section: "Прочее", is_set: false, price: null, recipe_confirmed: false, note: null, is_archived: false };
    setSel(m ?? blank); setConfirmed(m?.recipe_confirmed ?? false);
    if (!m) { setLines([]); setComps([]); return; }
    const sb = supabaseBrowser();
    const [{ data: rl }, { data: mc }] = await Promise.all([
      sb.from("recipe_lines").select("product_id, qty").eq("menu_item_id", m.id),
      sb.from("menu_item_components").select("component_id, qty").eq("set_id", m.id),
    ]);
    setLines((rl ?? []).map((l: { product_id: string; qty: number }) => ({ product_id: l.product_id, qty: String(Number(l.qty)), unit: products.find((p) => p.product_id === l.product_id)?.unit_code ?? "kg" })));
    setComps((mc ?? []).map((c: { component_id: string; qty: number }) => ({ component_id: c.component_id, qty: String(Number(c.qty)) })));
  }

  async function save() {
    if (!sel) return;
    if (lines.some((l) => !l.product_id || !(parseNum(l.qty) > 0)) || comps.some((c) => !c.component_id || !(parseNum(c.qty) > 0)))
      return toast("Заполните продукт и количество в каждой строке", "error");
    setBusy(true);
    const sb = supabaseBrowser();
    const { data: id, error } = await sb.rpc("menu_item_save", { p_id: sel.id || null, p_name: sel.name, p_section: sel.section, p_is_set: sel.is_set, p_price: sel.price, p_note: sel.note, p_archived: sel.is_archived });
    if (error) { setBusy(false); return toast(errText(error), "error"); }
    const r1 = await sb.rpc("recipe_save", { p_menu_item: id, p_lines: lines.map((l) => ({ product_id: l.product_id, qty: parseNum(l.qty), unit: l.unit })), p_confirmed: confirmed });
    if (r1.error) { setBusy(false); return toast(errText(r1.error), "error"); }
    if (sel.is_set || comps.length) {
      const r2 = await sb.rpc("set_components_save", { p_set: id, p_lines: comps.map((c) => ({ component_id: c.component_id, qty: parseNum(c.qty) })) });
      if (r2.error) { setBusy(false); return toast(errText(r2.error), "error"); }
    }
    setBusy(false); toast("Сохранено"); setSel(null); load();
  }

  const sections = useMemo(() => Array.from(new Set((items ?? []).map((i) => i.section))), [items]);
  const shown = (items ?? []).filter((i) => (filter === "all" || (filter === "ok" ? i.recipe_confirmed : !i.recipe_confirmed)) && (!q || i.name.toLowerCase().includes(q.toLowerCase())));
  const drafts = (items ?? []).filter((i) => !i.recipe_confirmed && !i.is_archived).length;

  return (
    <div>
      <PageTitle title="🍽 Рецептуры и меню" subtitle="Списание по продажам работает только для подтверждённых рецептур" />
      <div className="mb-3 rounded-xl bg-amber-50 p-3 text-sm text-amber-900">
        Меню загружено из ваших PDF. Нормы, которые прямо указаны в меню (например, «Сазан 0,5 кг — вес в сыром виде»), внесены как <b>черновики</b>.
        Остальные нормы не придуманы — заполните их по своим расчётам. Черновиков: <b>{drafts}</b>.
      </div>
      <div className="mb-3 flex flex-wrap gap-2">
        <input className="input max-w-xs" placeholder="🔍 Блюдо" value={q} onChange={(e) => setQ(e.target.value)} />
        {(["all", "draft", "ok"] as const).map((k) => <button key={k} className={filter === k ? "chip-on" : "chip-off"} onClick={() => setFilter(k)}>{k === "all" ? "Все" : k === "draft" ? "Черновики" : "Подтверждённые"}</button>)}
        <button className="btn-primary ml-auto" onClick={() => open(null)}>+ Блюдо / сет</button>
      </div>

      {sel && (
        <div className="card mb-4 space-y-3 border-brand-500 p-4">
          <div className="grid gap-3 sm:grid-cols-4">
            <div className="sm:col-span-2"><Field label="Название"><input className="input" value={sel.name} onChange={(e) => setSel({ ...sel, name: e.target.value })} /></Field></div>
            <Field label="Раздел"><input className="input" list="sections" value={sel.section} onChange={(e) => setSel({ ...sel, section: e.target.value })} /></Field>
            <Field label="Цена, ₸"><input className="input" inputMode="decimal" value={sel.price ?? ""} onChange={(e) => setSel({ ...sel, price: e.target.value ? parseNum(e.target.value) : null })} /></Field>
          </div>
          <datalist id="sections">{sections.map((s) => <option key={s} value={s} />)}</datalist>
          {sel.note && <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-700">{sel.note}</p>}
          <label className="flex items-center gap-2"><input type="checkbox" checked={sel.is_set} onChange={(e) => setSel({ ...sel, is_set: e.target.checked })} /> Это сет / комбо (состоит из других блюд)</label>

          <div>
            <h3 className="mb-1 font-semibold">Ингредиенты на 1 продажу</h3>
            {lines.map((l, i) => {
              const p = products.find((x) => x.product_id === l.product_id);
              return (
                <div key={i} className="mb-2 flex flex-wrap gap-2">
                  <select className="input min-w-48 flex-1" value={l.product_id} onChange={(e) => { const np = products.find((x) => x.product_id === e.target.value); const n = [...lines]; n[i] = { ...l, product_id: e.target.value, unit: np?.unit_code ?? "kg" }; setLines(n); }}>
                    <option value="">— продукт —</option>{products.map((p) => <option key={p.product_id} value={p.product_id}>{p.product_name}</option>)}
                  </select>
                  <input className="input w-24" inputMode="decimal" value={l.qty} onChange={(e) => { const n = [...lines]; n[i] = { ...l, qty: e.target.value }; setLines(n); }} />
                  <select className="input w-20" value={l.unit} onChange={(e) => { const n = [...lines]; n[i] = { ...l, unit: e.target.value }; setLines(n); }}>
                    {compatibleUnits(p?.unit_code ?? "kg").map((u) => <option key={u} value={u}>{UNITS[u].name}</option>)}
                  </select>
                  <button className="btn-secondary btn-sm h-12" onClick={() => setLines(lines.filter((_, j) => j !== i))}>✕</button>
                </div>
              );
            })}
            <button className="text-sm font-medium text-brand-700" onClick={() => setLines([...lines, { product_id: "", qty: "", unit: "kg" }])}>+ ингредиент</button>
          </div>

          {(sel.is_set || comps.length > 0) && (
            <div>
              <h3 className="mb-1 font-semibold">Состав сета (блюда из меню)</h3>
              {comps.map((c, i) => (
                <div key={i} className="mb-2 flex gap-2">
                  <select className="input flex-1" value={c.component_id} onChange={(e) => { const n = [...comps]; n[i] = { ...c, component_id: e.target.value }; setComps(n); }}>
                    <option value="">— блюдо —</option>{(items ?? []).filter((m) => m.id !== sel.id).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
                  </select>
                  <input className="input w-20" inputMode="decimal" value={c.qty} onChange={(e) => { const n = [...comps]; n[i] = { ...c, qty: e.target.value }; setComps(n); }} />
                  <button className="btn-secondary btn-sm h-12" onClick={() => setComps(comps.filter((_, j) => j !== i))}>✕</button>
                </div>
              ))}
              <button className="text-sm font-medium text-brand-700" onClick={() => setComps([...comps, { component_id: "", qty: "1" }])}>+ блюдо в сет</button>
              <p className="mt-1 text-xs text-slate-500">При продаже сета продукты списываются по рецептурам входящих блюд (только подтверждённых).</p>
            </div>
          )}

          <label className="flex items-start gap-2 rounded-xl bg-emerald-50 p-3">
            <input type="checkbox" className="mt-1" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
            <span><b>Рецептура проверена — списывать продукты при продаже.</b><br /><span className="text-sm text-slate-600">После этого ручной расход «Приготовление» по этим продуктам будет заблокирован, чтобы не было двойного списания.</span></span>
          </label>
          {sel.id && <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={sel.is_archived} onChange={(e) => setSel({ ...sel, is_archived: e.target.checked })} /> Убрать из меню (архив)</label>}
          <div className="flex gap-2"><button className="btn-primary" disabled={busy} onClick={save}>Сохранить</button><button className="btn-secondary" onClick={() => setSel(null)}>Закрыть</button></div>
        </div>
      )}

      {!items ? <Spinner /> : sections.map((s) => {
        const list = shown.filter((i) => i.section === s);
        if (!list.length) return null;
        return (
          <div key={s} className="mb-4">
            <h2 className="mb-1 text-sm font-semibold uppercase text-slate-500">{s}</h2>
            <div className="card divide-y">
              {list.map((m) => (
                <button key={m.id} onClick={() => open(m)} className={`flex w-full items-center gap-2 px-4 py-3 text-left ${m.is_archived ? "opacity-50" : ""}`}>
                  <span className="flex-1 font-medium">{m.name}</span>
                  <span className="text-sm text-slate-500">{fmtMoney(m.price)}</span>
                  <span className={`badge ${m.recipe_confirmed ? "bg-emerald-100 text-emerald-800" : "bg-amber-100 text-amber-800"}`}>{m.recipe_confirmed ? "подтверждена" : "черновик"}</span>
                </button>
              ))}
            </div>
          </div>
        );
      })}
      <p className="text-xs text-slate-400">Цены — справочно, из меню. {fmtNum(items?.length ?? 0)} позиций.</p>
    </div>
  );
}
