"use client";
import { useCallback, useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useApp } from "@/components/AppContext";
import { useToast } from "@/components/Toast";
import { useStock } from "@/components/useStock";
import { Field, PageTitle, Segmented } from "@/components/ui";
import { LOCATIONS, errText, fmtDateTime, fmtNum, newRequestId, parseNum } from "@/lib/format";

type Cat = { id: number; name: string; sort_order: number; is_archived: boolean };
type Audit = { id: number; at: string; table_name: string; action: string; user_id: string | null; new_data: Record<string, unknown> | null; old_data: Record<string, unknown> | null };

export default function Settings({ isOwner }: { isOwner: boolean }) {
  const [tab, setTab] = useState<"initial" | "cats" | "audit">("initial");
  return (
    <div className="mx-auto max-w-3xl">
      <PageTitle title="⚙️ Настройки" />
      <div className="mb-4">
        <Segmented value={tab} onChange={setTab} options={[{ value: "initial", label: "Нач. остатки" }, ...(isOwner ? [{ value: "cats" as const, label: "Категории" }, { value: "audit" as const, label: "Аудит" }] : [])]} />
      </div>
      {tab === "initial" && <Initial />}
      {tab === "cats" && isOwner && <Cats />}
      {tab === "audit" && isOwner && <AuditLog />}
    </div>
  );
}

/** Ввод начальных остатков: только для продуктов, по которым на точке ещё не было операций */
function Initial() {
  const { location } = useApp();
  const toast = useToast();
  const { rows, reload } = useStock();
  const [loc, setLoc] = useState<number>(location);
  const [vals, setVals] = useState<Record<string, string>>({});
  const [used, setUsed] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [q, setQ] = useState("");
  const loadUsed = useCallback(async () => {
    const { data } = await supabaseBrowser().from("stock_movements").select("product_id").eq("location_id", loc).limit(100000);
    setUsed(new Set((data ?? []).map((d: { product_id: string }) => d.product_id)));
  }, [loc]);
  useEffect(() => { loadUsed(); setVals({}); }, [loadUsed]);
  const list = rows.filter((r) => !used.has(r.product_id) && (!q || r.product_name.toLowerCase().includes(q.toLowerCase())));
  const filled = list.filter((r) => parseNum(vals[r.product_id] ?? "") > 0);

  async function save() {
    setBusy(true);
    let ok = 0;
    for (const r of filled) {
      const { error } = await supabaseBrowser().rpc("op_initial", { p_request_id: newRequestId(), p_location: loc, p_product: r.product_id, p_qty: parseNum(vals[r.product_id]), p_unit: r.unit_code, p_comment: "Начальный остаток" });
      if (error) toast(`${r.product_name}: ${errText(error)}`, "error"); else ok++;
    }
    setBusy(false); toast(`Внесено начальных остатков: ${ok}`); setVals({}); loadUsed(); reload();
  }

  return (
    <div className="card space-y-3 p-4">
      <p className="text-sm text-slate-600">Вносится один раз при запуске системы. После первой операции по продукту остаток меняется только приходом, расходом, перемещением или инвентаризацией.</p>
      <Segmented value={loc} onChange={setLoc} options={LOCATIONS.map((l) => ({ value: l.id, label: l.name }))} />
      <input className="input" placeholder="🔍 Поиск" value={q} onChange={(e) => setQ(e.target.value)} />
      <div className="max-h-[28rem] divide-y overflow-y-auto rounded-xl border">
        {list.length === 0 && <p className="p-4 text-center text-slate-500">По всем продуктам на этой точке уже есть операции</p>}
        {list.map((r) => (
          <div key={r.product_id} className="flex items-center gap-2 px-3 py-2">
            <span className="flex-1">{r.product_name} <span className="text-xs text-slate-500">{r.category_name}</span></span>
            <input className="input h-10 w-28 text-right" inputMode="decimal" value={vals[r.product_id] ?? ""} onChange={(e) => setVals({ ...vals, [r.product_id]: e.target.value })} />
            <span className="w-8 text-sm text-slate-500">{r.unit_name}</span>
          </div>
        ))}
      </div>
      <button className="btn-primary w-full" disabled={busy || !filled.length} onClick={save}>{busy ? "Сохраняем…" : `Внести (${filled.length})`}</button>
    </div>
  );
}

function Cats() {
  const toast = useToast();
  const [cats, setCats] = useState<Cat[]>([]);
  const [name, setName] = useState("");
  const load = useCallback(() => { supabaseBrowser().from("categories").select("*").order("sort_order").then(({ data }) => setCats(data ?? [])); }, []);
  useEffect(() => { load(); }, [load]);
  async function save(c: Partial<Cat> & { name: string }) {
    const { error } = await supabaseBrowser().rpc("category_save", { p_id: c.id ?? null, p_name: c.name, p_sort: c.sort_order ?? (cats.length + 1) * 10, p_archived: c.is_archived ?? false });
    if (error) return toast(errText(error), "error");
    toast("Сохранено"); setName(""); load();
  }
  return (
    <div className="card space-y-3 p-4">
      <div className="flex gap-2"><input className="input" placeholder="Новая категория" value={name} onChange={(e) => setName(e.target.value)} /><button className="btn-primary" onClick={() => name && save({ name })}>Добавить</button></div>
      <div className="divide-y">
        {cats.map((c) => (
          <div key={c.id} className={`flex items-center gap-2 py-2 ${c.is_archived ? "opacity-50" : ""}`}>
            <span className="flex-1">{c.name}</span>
            <button className="btn-secondary btn-sm" onClick={() => { const n = prompt("Новое название", c.name); if (n) save({ ...c, name: n }); }}>Переименовать</button>
            <button className="btn-secondary btn-sm" onClick={() => save({ ...c, is_archived: !c.is_archived })}>{c.is_archived ? "Вернуть" : "В архив"}</button>
          </div>
        ))}
      </div>
    </div>
  );
}

function AuditLog() {
  const [rows, setRows] = useState<Audit[]>([]);
  const [users, setUsers] = useState<Record<string, string>>({});
  useEffect(() => {
    const sb = supabaseBrowser();
    sb.from("audit_log").select("*").order("id", { ascending: false }).limit(200).then(({ data }) => setRows(data ?? []));
    sb.from("profiles").select("id, full_name").then(({ data }) => setUsers(Object.fromEntries((data ?? []).map((u: { id: string; full_name: string }) => [u.id, u.full_name]))));
  }, []);
  const T: Record<string, string> = { products: "Продукт", profiles: "Сотрудник", categories: "Категория", menu_items: "Блюдо", recipe_lines: "Рецептура", menu_item_components: "Состав сета", transfers: "Перемещение" };
  const A: Record<string, string> = { INSERT: "создано", UPDATE: "изменено", DELETE: "удалено" };
  return (
    <div className="card overflow-x-auto">
      <table className="tbl"><thead><tr><th>Когда</th><th>Кто</th><th>Что</th><th>Изменения</th></tr></thead>
        <tbody>{rows.map((r) => {
          const changed = r.old_data && r.new_data ? Object.keys(r.new_data).filter((k) => !["updated_at"].includes(k) && JSON.stringify(r.new_data![k]) !== JSON.stringify(r.old_data![k])) : [];
          const label = (r.new_data ?? r.old_data)?.name ?? (r.new_data ?? r.old_data)?.full_name ?? (r.new_data ?? r.old_data)?.number ?? "";
          return (<tr key={r.id}><td className="whitespace-nowrap">{fmtDateTime(r.at)}</td><td>{r.user_id ? users[r.user_id] ?? "—" : "система"}</td>
            <td>{T[r.table_name] ?? r.table_name} {String(label)} — {A[r.action]}</td>
            <td className="text-xs text-slate-600">{changed.map((k) => `${k}: ${fmtVal(r.old_data![k])} → ${fmtVal(r.new_data![k])}`).join("; ")}</td></tr>);
        })}</tbody></table>
    </div>
  );
}
const fmtVal = (v: unknown) => (typeof v === "number" ? fmtNum(v) : v == null ? "—" : String(v));
