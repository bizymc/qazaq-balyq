"use client";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useToast } from "@/components/Toast";
import { Field, PageTitle } from "@/components/ui";
import { ROLE_LABEL, errText, locName } from "@/lib/format";
import type { Profile, Role } from "@/lib/types";
import { createEmployee, resetPassword, setBlocked } from "./actions";

export default function Employees({ initial, meId }: { initial: Profile[]; meId: string }) {
  const toast = useToast();
  const router = useRouter();
  const [adding, setAdding] = useState(false);
  const [f, setF] = useState({ login: "", fullName: "", password: "", role: "worker" as Role, canInventory: false });
  const [busy, setBusy] = useState(false);

  async function create() {
    setBusy(true);
    const r = await createEmployee(f);
    setBusy(false);
    if (!r.ok) return toast(r.error, "error");
    toast(`Аккаунт создан. Логин: ${f.login.toLowerCase()}`);
    setF({ login: "", fullName: "", password: "", role: "worker", canInventory: false }); setAdding(false); router.refresh();
  }
  async function update(p: Profile, patch: Partial<Profile>) {
    const n = { ...p, ...patch };
    const { error } = await supabaseBrowser().rpc("profile_update", { p_id: p.id, p_full_name: n.full_name, p_role: n.role, p_is_active: n.is_active, p_can_inventory: n.can_inventory });
    if (error) return toast(errText(error), "error");
    if (patch.is_active !== undefined) { const r = await setBlocked(p.id, !patch.is_active); if (!r.ok) toast(r.error, "error"); }
    toast("Сохранено"); router.refresh();
  }
  async function resetPw(p: Profile) {
    const pw = prompt(`Новый пароль для ${p.full_name} (минимум 8 символов):`);
    if (!pw) return;
    const r = await resetPassword(p.id, pw);
    toast(r.ok ? "Пароль изменён" : r.error, r.ok ? "ok" : "error");
  }

  return (
    <div>
      <PageTitle title="👥 Сотрудники" subtitle="Один аккаунт — работа на обеих точках" />
      {!adding ? <button className="btn-primary mb-4" onClick={() => setAdding(true)}>+ Добавить сотрудника</button> : (
        <div className="card mb-4 space-y-3 p-4">
          <h2 className="font-bold">Новый сотрудник</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Имя и должность"><input className="input" placeholder="Айдос, повар" value={f.fullName} onChange={(e) => setF({ ...f, fullName: e.target.value })} /></Field>
            <Field label="Логин (латиницей)" hint="Например: aidos"><input className="input" autoCapitalize="none" value={f.login} onChange={(e) => setF({ ...f, login: e.target.value.toLowerCase().replace(/[^a-z0-9._-]/g, "") })} /></Field>
            <Field label="Пароль" hint="Минимум 8 символов. Передайте сотруднику лично."><input className="input" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} /></Field>
            <Field label="Роль">
              <select className="input" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
                <option value="worker">Сотрудник (повар)</option><option value="viewer">Семья — только просмотр и отчёт кассы</option><option value="manager">Менеджер</option><option value="owner">Владелец / админ</option>
              </select>
            </Field>
            {f.role === "worker" && <label className="flex items-center gap-2"><input type="checkbox" checked={f.canInventory} onChange={(e) => setF({ ...f, canInventory: e.target.checked })} /> Разрешить инвентаризацию</label>}
          </div>
          <div className="flex gap-2"><button className="btn-primary" disabled={busy} onClick={create}>{busy ? "Создаём…" : "Создать аккаунт"}</button><button className="btn-secondary" onClick={() => setAdding(false)}>Отмена</button></div>
        </div>
      )}
      <div className="space-y-2">
        {initial.map((p) => (
          <div key={p.id} className={`card flex flex-wrap items-center gap-3 p-4 ${p.is_active ? "" : "opacity-60"}`}>
            <div className="min-w-48 flex-1">
              <div className="font-bold">{p.full_name} {!p.is_active && <span className="badge bg-red-100 text-red-700">заблокирован</span>}</div>
              <div className="text-sm text-slate-500">логин: {p.login} · последняя точка: {locName(p.current_location_id)}</div>
            </div>
            <select className="input h-10 w-40" value={p.role} disabled={p.id === meId} onChange={(e) => update(p, { role: e.target.value as Role })}>
              {Object.entries(ROLE_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            {p.role === "worker" && <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={p.can_inventory} onChange={(e) => update(p, { can_inventory: e.target.checked })} /> Инвентаризация</label>}
            <Link href={`/history?user=${p.id}`} className="btn-secondary btn-sm">История</Link>
            <button className="btn-secondary btn-sm" onClick={() => resetPw(p)}>Пароль</button>
            {p.id !== meId && (
              <button className={p.is_active ? "btn-danger btn-sm" : "btn-secondary btn-sm"} onClick={() => update(p, { is_active: !p.is_active })}>
                {p.is_active ? "Заблокировать" : "Разблокировать"}
              </button>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}
