"use client";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useToast } from "@/components/Toast";
import { useStock } from "@/components/useStock";
import { Field, PageTitle, Spinner } from "@/components/ui";
import { BASE_UNITS, UNITS, errText, fmtNum, parseNum } from "@/lib/format";
import type { ProductRow } from "@/lib/types";

const KIND: Record<string, string> = { raw: "Сырьё", processed: "Обработанный / полуфабрикат", goods: "Готовый товар" };
type Cat = { id: number; name: string; is_archived: boolean };
type Form = { id: string | null; name: string; category: number; unit: string; kind: string; min: string; note: string; archived: boolean };

export default function Products() {
  const toast = useToast();
  const { rows, loading, reload } = useStock({ includeArchived: true });
  const [cats, setCats] = useState<Cat[]>([]);
  const [q, setQ] = useState("");
  const [showArch, setShowArch] = useState(false);
  const [form, setForm] = useState<Form | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => { supabaseBrowser().from("categories").select("id, name, is_archived").order("sort_order").then(({ data }) => setCats(data ?? [])); }, []);

  const edit = (r: ProductRow) => setForm({ id: r.product_id, name: r.product_name, category: r.category_id, unit: r.unit_code, kind: r.kind, min: String(r.min_stock || ""), note: "", archived: r.is_archived });
  const add = () => setForm({ id: null, name: "", category: cats[0]?.id ?? 1, unit: "kg", kind: "raw", min: "", note: "", archived: false });

  async function save() {
    if (!form) return;
    setBusy(true);
    const { error } = await supabaseBrowser().rpc("product_save", {
      p_id: form.id, p_name: form.name, p_category: form.category, p_unit: form.unit, p_kind: form.kind,
      p_min_stock: form.min ? parseNum(form.min) : 0, p_note: form.note || null, p_archived: form.archived,
    });
    setBusy(false);
    if (error) return toast(errText(error), "error");
    toast(form.id ? "Продукт обновлён" : "Продукт добавлен"); setForm(null); reload();
  }

  const list = rows.filter((r) => (showArch || !r.is_archived) && (!q || r.product_name.toLowerCase().includes(q.toLowerCase())));
  return (
    <div>
      <PageTitle title="🐟 Все продукты" subtitle="Единый каталог для Navoi и Esenjan" />
      <div className="mb-3 flex flex-wrap gap-2">
        <input className="input max-w-xs" placeholder="🔍 Поиск" value={q} onChange={(e) => setQ(e.target.value)} />
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showArch} onChange={(e) => setShowArch(e.target.checked)} /> Показать архив</label>
        <button className="btn-primary ml-auto" onClick={add}>+ Новый продукт</button>
      </div>
      {form && (
        <div className="card mb-4 space-y-3 border-brand-500 p-4">
          <h2 className="font-bold">{form.id ? "Редактирование продукта" : "Новый продукт"}</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Название"><input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus /></Field>
            <Field label="Категория">
              <select className="input" value={form.category} onChange={(e) => setForm({ ...form, category: Number(e.target.value) })}>
                {cats.filter((c) => !c.is_archived || c.id === form.category).map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </Field>
            <Field label="Единица учёта" hint="Граммы и миллилитры вводятся автоматически в кг и л">
              <select className="input" value={form.unit} onChange={(e) => setForm({ ...form, unit: e.target.value })}>
                {BASE_UNITS.map((u) => <option key={u} value={u}>{UNITS[u].name}</option>)}
              </select>
            </Field>
            <Field label="Тип">
              <select className="input" value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value })}>
                {Object.entries(KIND).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </Field>
            <Field label="Минимальный остаток (подсветка)"><input className="input" inputMode="decimal" value={form.min} onChange={(e) => setForm({ ...form, min: e.target.value })} /></Field>
            {form.id && <label className="flex items-center gap-2 pt-6"><input type="checkbox" checked={form.archived} onChange={(e) => setForm({ ...form, archived: e.target.checked })} /> В архиве (скрыт из форм)</label>}
          </div>
          <div className="flex gap-2"><button className="btn-primary" disabled={busy} onClick={save}>Сохранить</button><button className="btn-secondary" onClick={() => setForm(null)}>Отмена</button></div>
        </div>
      )}
      {loading ? <Spinner /> : (
        <div className="card overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>Продукт</th><th>Категория</th><th>Ед.</th><th>Тип</th><th className="text-right">Navoi</th><th className="text-right">Esenjan</th><th></th></tr></thead>
            <tbody>{list.map((r) => (
              <tr key={r.product_id} className={r.is_archived ? "opacity-50" : ""}>
                <td className="font-medium">{r.product_name}{r.is_archived && " (архив)"}</td><td>{r.category_name}</td><td>{r.unit_name}</td>
                <td className="text-xs">{KIND[r.kind]}</td><td className="text-right">{fmtNum(r.navoi_qty)}</td><td className="text-right">{fmtNum(r.esenjan_qty)}</td>
                <td><button className="btn-secondary btn-sm" onClick={() => edit(r)}>Изменить</button></td>
              </tr>))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
