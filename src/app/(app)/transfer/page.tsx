"use client";
import { useCallback, useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useApp } from "@/components/AppContext";
import { useToast } from "@/components/Toast";
import { useStock, qtyAt } from "@/components/useStock";
import { ProductPicker } from "@/components/ProductPicker";
import { QtyInput } from "@/components/QtyInput";
import { ConfirmDialog, CurrentLocation, Empty, Field, PageTitle, Segmented } from "@/components/ui";
import { STATUS_COLOR, STATUS_LABEL, UNITS, errText, fmtDateTime, fmtQty, locName, newRequestId, parseNum, toBase } from "@/lib/format";
import type { ProductRow, TransferRow } from "@/lib/types";

type Line = { product: ProductRow; qty: number; unit: string };

export default function TransferPage() {
  const { location } = useApp();
  const [tab, setTab] = useState<"send" | "incoming" | "all">(() =>
    typeof window !== "undefined" && new URLSearchParams(window.location.search).get("tab") === "incoming" ? "incoming" : "send");
  const [incoming, setIncoming] = useState(0);
  return (
    <div className="mx-auto max-w-2xl">
      <PageTitle title="🔄 Перемещение" subtitle="Между Navoi и Esenjan" />
      <div className="mb-4">
        <Segmented value={tab} onChange={setTab} options={[
          { value: "send", label: "Отправить" },
          { value: "incoming", label: `Входящие${incoming ? ` (${incoming})` : ""}` },
          { value: "all", label: "Все" },
        ]} />
      </div>
      {tab === "send" && <SendForm />}
      <TransferList mode={tab === "incoming" ? "incoming" : "all"} hidden={tab === "send"} location={location} onIncoming={setIncoming} />
    </div>
  );
}

function SendForm() {
  const { location } = useApp();
  const toast = useToast();
  const { rows, reload } = useStock();
  const from = location;
  const to = from === 1 ? 2 : 1;
  const [ask, setAsk] = useState<Line[] | null>(null);
  const [product, setProduct] = useState<ProductRow | null>(null);
  const [qty, setQty] = useState("");
  const [unit, setUnit] = useState("kg");
  const [lines, setLines] = useState<Line[]>([]);
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [reqId, setReqId] = useState(newRequestId);

  const pick = (p: ProductRow | null) => { setProduct(p); if (p) setUnit(p.unit_code); };
  const n = parseNum(qty);
  const usedBase = (pid: string) => lines.filter((l) => l.product.product_id === pid).reduce((s, l) => s + toBase(l.qty, l.unit, l.product.unit_code), 0);
  const over = product && n > 0 && toBase(n, unit, product.unit_code) + usedBase(product.product_id) > qtyAt(product, from) + 1e-9;

  function addLine() {
    if (!product || !(n > 0) || over) return toast(!product ? "Выберите продукт" : over ? "Недостаточно остатка" : "Введите количество", "error");
    if (lines.some((l) => l.product.product_id === product.product_id)) return toast("Этот продукт уже в списке", "error");
    setLines([...lines, { product, qty: n, unit }]); setProduct(null); setQty("");
  }

  function prepare() {
    const all = [...lines];
    if (product && n > 0) {
      if (over) return toast("Недостаточно остатка", "error");
      if (!all.some((l) => l.product.product_id === product.product_id)) all.push({ product, qty: n, unit });
    }
    if (all.length === 0) return toast("Добавьте продукт и количество", "error");
    setAsk(all);
  }

  async function send() {
    const all = ask ?? [];
    setBusy(true);
    const { error } = await supabaseBrowser().rpc("transfer_send", {
      p_request_id: reqId, p_from: from, p_to: to, p_comment: comment || null,
      p_items: all.map((l) => ({ product_id: l.product.product_id, qty: l.qty, unit: l.unit })),
    });
    setBusy(false);
    setAsk(null);
    if (error) return toast(errText(error), "error");
    toast(`Отправлено ${locName(from)} → ${locName(to)}. Товар «в пути», пока ${locName(to)} не подтвердит получение.`);
    setReqId(newRequestId()); setLines([]); setProduct(null); setQty(""); setComment("");
    reload();
  }

  return (
    <div className="card space-y-4 p-4">
      <CurrentLocation name={`${locName(from)} → ${locName(to)}`} />
      {lines.length > 0 && (
        <div className="rounded-xl bg-slate-50 p-3">
          {lines.map((l, i) => (
            <div key={i} className="flex items-center justify-between py-1">
              <span>{l.product.product_name} — <b>{fmtQty(l.qty, UNITS[l.unit].name)}</b></span>
              <button className="text-sm text-red-600" onClick={() => setLines(lines.filter((_, j) => j !== i))}>убрать</button>
            </div>
          ))}
        </div>
      )}
      <ProductPicker rows={rows} location={from} value={product} onChange={pick} onlyInStock />
      {product && (
        <>
          <QtyInput baseUnit={product.unit_code} qty={qty} unit={unit} onQty={setQty} onUnit={setUnit} />
          {over && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">На {locName(from)} только {fmtQty(qtyAt(product, from), product.unit_name)}.</p>}
          <button type="button" className="btn-secondary w-full" onClick={addLine}>+ Добавить ещё продукт</button>
        </>
      )}
      <Field label="Комментарий"><input className="input" value={comment} onChange={(e) => setComment(e.target.value)} /></Field>
      <button className="btn-primary w-full text-lg" disabled={busy || (!product && lines.length === 0)} onClick={prepare}>
        Отправить в {locName(to)}
      </button>
      <ConfirmDialog open={!!ask} title={`Отправить в ${locName(to)}?`} confirmLabel="Да, отправить" busy={busy}
        onConfirm={send} onCancel={() => setAsk(null)}>
        <p className="mb-2 font-semibold">{locName(from)} → {locName(to)}</p>
        {(ask ?? []).map((l, i) => <p key={i} className="text-lg">• {l.product.product_name} — <b>{fmtQty(l.qty, UNITS[l.unit].name)}</b></p>)}
        <p className="mt-2 text-sm text-slate-500">Товар сразу уйдёт с остатка {locName(from)}.</p>
      </ConfirmDialog>
    </div>
  );
}

function TransferList({ mode, hidden, location, onIncoming }: {
  mode: "incoming" | "all"; hidden: boolean; location: number; onIncoming: (n: number) => void;
}) {
  const [list, setList] = useState<TransferRow[] | null>(null);
  const load = useCallback(async () => {
    const { data } = await supabaseBrowser().from("v_transfers").select("*").order("created_at", { ascending: false }).limit(100);
    const rows = (data ?? []) as TransferRow[];
    setList(rows);
    onIncoming(rows.filter((t) => t.to_location_id === location && ["sent", "in_transit"].includes(t.status)).length);
  }, [location, onIncoming]);
  useEffect(() => {
    load();
    const sb = supabaseBrowser();
    const ch = sb.channel("transfers-live").on("postgres_changes", { event: "*", schema: "public", table: "transfers" }, () => load()).subscribe();
    return () => { sb.removeChannel(ch); };
  }, [load]);
  if (hidden) return null;
  if (!list) return <div className="py-8 text-center text-slate-400">Загрузка…</div>;
  const shown = mode === "incoming"
    ? list.filter((t) => t.to_location_id === location && ["sent", "in_transit"].includes(t.status))
    : list;
  if (shown.length === 0) return <Empty text={mode === "incoming" ? `Нет товара, ожидающего приёма на ${locName(location)}` : "Перемещений пока нет"} />;
  return <div className="space-y-3">{shown.map((t) => <TransferCard key={t.id} t={t} location={location} onDone={load} />)}</div>;
}

function TransferCard({ t, location, onDone }: { t: TransferRow; location: number; onDone: () => void }) {
  const { profile } = useApp();
  const toast = useToast();
  const open = ["sent", "in_transit"].includes(t.status);
  const [recv, setRecv] = useState<Record<string, string>>(() => Object.fromEntries(t.items.map((i) => [i.id, String(i.qty_sent)])));
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [reqId] = useState(newRequestId);
  const canReceive = open && (t.to_location_id === location || profile.role === "owner" || profile.role === "manager");

  async function receive() {
    const items = t.items.map((i) => ({ item_id: i.id, qty_received: parseNum(recv[i.id]) }));
    if (items.some((i) => !(i.qty_received >= 0))) return toast("Проверьте принятое количество", "error");
    setBusy(true);
    const { data, error } = await supabaseBrowser().rpc("transfer_receive", { p_request_id: reqId, p_transfer: t.id, p_items: items, p_comment: comment || null });
    setBusy(false);
    if (error) return toast(errText(error), "error");
    toast(data === "partial" ? "Принято частично. Расхождение зафиксировано." : "Товар принят полностью");
    onDone();
  }
  const [cancelOpen, setCancelOpen] = useState(false);
  const [why, setWhy] = useState("Ошибся — отправил случайно");
  async function cancel() {
    setBusy(true);
    const { error } = await supabaseBrowser().rpc("transfer_cancel", { p_request_id: newRequestId(), p_transfer: t.id, p_comment: why });
    setBusy(false); setCancelOpen(false);
    if (error) return toast(errText(error), "error");
    toast("Перемещение отменено, товар вернулся на " + t.from_name); onDone();
  }

  return (
    <div className="card p-4">
      <div className="mb-2 flex flex-wrap items-center gap-2">
        <span className="font-bold">№{t.number}</span>
        <span className="font-semibold">{t.from_name} → {t.to_name}</span>
        <span className={`badge ${STATUS_COLOR[t.status]}`}>{STATUS_LABEL[t.status]}</span>
        <span className="ml-auto text-xs text-slate-500">{fmtDateTime(t.created_at)}</span>
      </div>
      <p className="mb-2 text-xs text-slate-500">Отправил: {t.created_by_name}{t.received_by_name ? ` · Принял: ${t.received_by_name}` : ""}{t.comment ? ` · «${t.comment}»` : ""}</p>
      <div className="divide-y divide-slate-100">
        {t.items.map((i) => (
          <div key={i.id} className="flex items-center justify-between gap-3 py-2">
            <div>
              <div className="font-medium">{i.product_name}</div>
              <div className="text-sm text-slate-500">
                отправлено {fmtQty(i.qty_sent, i.unit_name)}
                {i.qty_received != null && <> · принято {fmtQty(i.qty_received, i.unit_name)}</>}
                {Number(i.discrepancy) > 0 && <b className="text-red-600"> · расхождение {fmtQty(i.discrepancy, i.unit_name)}</b>}
              </div>
            </div>
            {canReceive && (
              <div className="flex items-center gap-1">
                <input className="input h-11 w-24 text-right" inputMode="decimal" value={recv[i.id]}
                  onChange={(e) => setRecv({ ...recv, [i.id]: e.target.value })} />
                <span className="text-sm text-slate-500">{i.unit_name}</span>
              </div>
            )}
          </div>
        ))}
      </div>
      {canReceive && (
        <div className="mt-3 space-y-2">
          <input className="input" placeholder="Комментарий при приёме (например, недовес)" value={comment} onChange={(e) => setComment(e.target.value)} />
          <button className="btn-primary w-full" disabled={busy} onClick={receive}>{busy ? "Сохраняем…" : "Подтвердить получение"}</button>
          <p className="text-xs text-slate-500">Если пришло меньше — исправьте число. Разница будет записана как расхождение.</p>
        </div>
      )}
      {open && (profile.role === "owner" || profile.role === "manager" || t.from_location_id === location) && (
        <button className="btn-secondary btn-sm mt-3 text-red-700" onClick={() => setCancelOpen(true)}>Отменить перемещение</button>
      )}
      <ConfirmDialog open={cancelOpen} title={`Отменить перемещение №${t.number}?`} confirmLabel="Да, отменить" danger busy={busy}
        onConfirm={cancel} onCancel={() => setCancelOpen(false)}>
        <p className="mb-3">Товар вернётся на {t.from_name}. Причина:</p>
        <div className="grid gap-2">
          {["Ошибся — отправил случайно", "Не тот продукт или количество", "Отправку отменили"].map((w) => (
            <button key={w} type="button" onClick={() => setWhy(w)}
              className={`rounded-xl border px-3 py-3 text-left ${why === w ? "border-cocoa-900 bg-cocoa-900 text-white" : "border-slate-300"}`}>{w}</button>
          ))}
        </div>
      </ConfirmDialog>
      {t.receive_comment && <p className="mt-2 text-sm text-slate-600">Комментарий получателя: {t.receive_comment}</p>}
    </div>
  );
}
