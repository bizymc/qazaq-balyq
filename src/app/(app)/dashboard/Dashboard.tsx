"use client";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useStock } from "@/components/useStock";
import { PageTitle, Spinner } from "@/components/ui";
import { LOCATIONS, STATUS_LABEL, fmtDateTime, fmtNum, todayAlmaty } from "@/lib/format";
import type { TransferRow } from "@/lib/types";

type Today = { location_id: number; name: string; products_in_stock: number; receipts_today: number; expenses_today: number; outgoing_in_transit: number; incoming_waiting: number; open_shortages: number };
type Short = { id: string; location_name: string; product_name: string; unit_name: string; qty_open: number; business_date: string };
type Mv = { product_id: string; location_id: number; movement: string; qty: number };

export default function Dashboard() {
  const { rows, loading } = useStock({ live: true });
  const [today, setToday] = useState<Today[]>([]);
  const [transit, setTransit] = useState<TransferRow[]>([]);
  const [q, setQ] = useState("");
  const [cat, setCat] = useState("all");
  const [loc, setLoc] = useState<"all" | "1" | "2">("all");
  const [from, setFrom] = useState(todayAlmaty());
  const [to, setTo] = useState(todayAlmaty());
  const [mv, setMv] = useState<Mv[]>([]);
  const [shorts, setShorts] = useState<Short[]>([]);

  useEffect(() => {
    const sb = supabaseBrowser();
    const load = () => {
      sb.from("v_location_today").select("*").order("location_id").then(({ data }) => setToday(data ?? []));
      sb.from("v_shortages").select("*").eq("status", "open").order("created_at").then(({ data }) => setShorts((data ?? []) as Short[]));
      sb.from("v_transfers").select("*").in("status", ["sent", "in_transit", "partial"]).order("created_at", { ascending: false }).limit(30)
        .then(({ data }) => setTransit((data ?? []) as TransferRow[]));
    };
    load();
    const ch = sb.channel("dash-ops").on("postgres_changes", { event: "INSERT", schema: "public", table: "operations" }, load).subscribe();
    return () => { sb.removeChannel(ch); };
  }, []);

  useEffect(() => {
    if (!from || !to) return;
    supabaseBrowser().from("v_history").select("product_id, location_id, movement, qty")
      .gte("business_date", from).lte("business_date", to).limit(20000)
      .then(({ data }) => setMv((data ?? []) as Mv[]));
  }, [from, to]);

  const period = useMemo(() => {
    const m = new Map<string, { inc: number; out: number }>();
    for (const x of mv) {
      if (loc !== "all" && String(x.location_id) !== loc) continue;
      const e = m.get(x.product_id) ?? { inc: 0, out: 0 };
      if (x.movement === "receipt" || x.movement === "initial") e.inc += Number(x.qty);
      if (x.movement === "expense" || x.movement === "sale") e.out += -Number(x.qty);
      m.set(x.product_id, e);
    }
    return m;
  }, [mv, loc]);

  const cats = useMemo(() => Array.from(new Set(rows.map((r) => r.category_name))), [rows]);
  const list = rows.filter((r) => (cat === "all" || r.category_name === cat) && (!q || r.product_name.toLowerCase().includes(q.toLowerCase()))
    && (loc === "all" ? r.network_qty > 0 || period.has(r.product_id) : (loc === "1" ? r.navoi_qty : r.esenjan_qty) > 0 || period.has(r.product_id)));

  return (
    <div>
      <PageTitle title="📊 Dashboard" subtitle="Обе точки в реальном времени" />
      <div className="grid gap-3 sm:grid-cols-2">
        {LOCATIONS.map((l) => {
          const t = today.find((x) => x.location_id === l.id);
          return (
            <div key={l.id} className="card p-4">
              <div className="mb-3 flex items-center justify-between"><h2 className="text-2xl font-black">{l.name.toUpperCase()}</h2><span className="text-xs text-slate-500">{l.address}</span></div>
              <div className="grid grid-cols-2 gap-2 text-sm">
                <Stat label="Позиций в наличии" v={t?.products_in_stock} />
                <Stat label="Приходов сегодня" v={t?.receipts_today} />
                <Stat label="Расходов сегодня" v={t?.expenses_today} />
                <Stat label="Перемещения" v={t ? `↗ ${t.outgoing_in_transit} · ↘ ${t.incoming_waiting}` : undefined} hint="отправлено в пути · ждёт приёма" />
                {!!t?.open_shortages && <div className="col-span-2 rounded-xl bg-red-50 p-3 text-red-800"><b>Минус-лист: {t.open_shortages}</b> — продано больше, чем числилось</div>}
              </div>
            </div>
          );
        })}
      </div>

      {shorts.length > 0 && (
        <div className="card mt-4 border-red-300 p-4">
          <h2 className="mb-1 font-bold text-red-800">Минус-лист: продано больше, чем числилось на складе</h2>
          <p className="mb-2 text-sm text-slate-600">Закроется автоматически при следующем приходе этого продукта или при инвентаризации. Частые записи здесь — повод проверить приходы или рецептуру.</p>
          <div className="divide-y">
            {shorts.map((s) => (
              <div key={s.id} className="flex flex-wrap gap-2 py-2 text-sm">
                <b>{s.location_name}</b><span>{s.product_name}</span><b className="text-red-700">−{fmtNum(s.qty_open)} {s.unit_name}</b>
                <span className="ml-auto text-xs text-slate-500">смена {s.business_date.split("-").reverse().join(".")}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {transit.length > 0 && (
        <div className="card mt-4 p-4">
          <h2 className="mb-2 font-bold">Неподтверждённые и проблемные перемещения</h2>
          <div className="divide-y">
            {transit.map((t) => (
              <div key={t.id} className="flex flex-wrap items-center gap-2 py-2 text-sm">
                <b>№{t.number}</b> {t.from_name} → {t.to_name}
                <span className={`badge ${t.status === "partial" ? "bg-orange-100 text-orange-800" : "bg-amber-100 text-amber-800"}`}>{STATUS_LABEL[t.status]}</span>
                <span className="text-slate-600">{t.items.map((i) => `${i.product_name} ${fmtNum(i.qty_sent)} ${i.unit_name}${Number(i.discrepancy) > 0 ? ` (расхожд. ${fmtNum(i.discrepancy)})` : ""}`).join(", ")}</span>
                <span className="ml-auto text-xs text-slate-500">{fmtDateTime(t.created_at)} · {t.created_by_name}</span>
              </div>
            ))}
          </div>
          <Link href="/transfer" className="mt-2 inline-block text-sm font-medium text-brand-700">Все перемещения →</Link>
        </div>
      )}

      <h2 className="mb-2 mt-6 text-lg font-bold">Общий остаток двух точек</h2>
      <div className="card mb-3 grid gap-2 p-3 sm:grid-cols-5">
        <input className="input sm:col-span-2" placeholder="🔍 Поиск продукта" value={q} onChange={(e) => setQ(e.target.value)} />
        <select className="input" value={cat} onChange={(e) => setCat(e.target.value)}>
          <option value="all">Все категории</option>{cats.map((c) => <option key={c}>{c}</option>)}
        </select>
        <select className="input" value={loc} onChange={(e) => setLoc(e.target.value as "all" | "1" | "2")}>
          <option value="all">Обе точки</option><option value="1">Navoi</option><option value="2">Esenjan</option>
        </select>
        <div className="flex gap-1"><input className="input px-1 text-sm" type="date" value={from} onChange={(e) => setFrom(e.target.value)} /><input className="input px-1 text-sm" type="date" value={to} onChange={(e) => setTo(e.target.value)} /></div>
      </div>
      {loading ? <Spinner /> : (
        <div className="card overflow-x-auto">
          <table className="tbl">
            <thead><tr><th>Продукт</th>
              {loc !== "2" && <th className="text-right">Navoi</th>}{loc !== "1" && <th className="text-right">Esenjan</th>}
              {loc === "all" && <th className="text-right">Общий остаток</th>}<th className="text-right">В пути</th>
              <th className="text-right">Приход за период</th><th className="text-right">Расход за период</th></tr></thead>
            <tbody>
              {list.map((r) => {
                const p = period.get(r.product_id);
                return (
                  <tr key={r.product_id} className={r.min_stock > 0 && r.on_hand_qty < r.min_stock ? "bg-red-50" : ""}>
                    <td><Link className="font-medium hover:underline" href={`/product/${r.product_id}`}>{r.product_name}</Link><div className="text-xs text-slate-500">{r.category_name} · {r.unit_name}</div></td>
                    {loc !== "2" && <td className="text-right tabular-nums">{fmtNum(r.navoi_qty)}</td>}
                    {loc !== "1" && <td className="text-right tabular-nums">{fmtNum(r.esenjan_qty)}</td>}
                    {loc === "all" && <td className="text-right font-bold tabular-nums">{fmtNum(r.on_hand_qty)}</td>}
                    <td className="text-right tabular-nums text-amber-700">{r.in_transit_qty ? fmtNum(r.in_transit_qty) : ""}</td>
                    <td className="text-right tabular-nums text-emerald-700">{p?.inc ? "+" + fmtNum(p.inc) : ""}</td>
                    <td className="text-right tabular-nums text-red-700">{p?.out ? "−" + fmtNum(p.out) : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

function Stat({ label, v, hint }: { label: string; v: number | string | undefined; hint?: string }) {
  return <div className="rounded-xl bg-slate-50 p-3" title={hint}><div className="text-xs text-slate-500">{label}</div><div className="text-xl font-bold">{v ?? "…"}</div></div>;
}
