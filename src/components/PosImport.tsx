"use client";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useApp } from "./AppContext";
import { useToast } from "./Toast";
import { ConfirmDialog, Segmented } from "./ui";
import { LOCATIONS, errText, fmtDateTime, fmtMoney, fmtNum, locName } from "@/lib/format";
import { parsePosText, pdfToText, suggestMenuItem, type PosReport } from "@/lib/posReport";

type MenuItem = { id: string; name: string; price: number | null; recipe_confirmed: boolean; is_archived: boolean };
type Alias = { pos_name_norm: string; menu_item_id: string | null; ignore: boolean };
type Need = { product_id: string; product_name: string; unit_name: string; need: number; available: number; short: number };
type Preview = { unmapped: string[]; needs: Need[]; not_written_off: string[] };
type Imp = { id: string; created_at: string; location_id: number; period_label: string; report_total: number | null; lines_count: number; who: { full_name: string } | null };
type Group = { key: string; name: string; qty: number; sum: number };

const IGNORE = "__ignore", CREATE = "__create";
const normName = (s: string) => s.trim().toLowerCase().replace(/ё/g, "е").replace(/\s+/g, " ");

export function PosImport() {
  const { location } = useApp();
  const toast = useToast();
  const [report, setReport] = useState<PosReport | null>(null);
  const [loc, setLoc] = useState<number>(location);
  const [menu, setMenu] = useState<MenuItem[]>([]);
  const [aliases, setAliases] = useState<Map<string, Alias>>(new Map());
  const [choice, setChoice] = useState<Record<string, string>>({});
  const [preview, setPreview] = useState<Preview | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [paste, setPaste] = useState(false);
  const [text, setText] = useState("");
  const [imports, setImports] = useState<Imp[]>([]);
  const [ask, setAsk] = useState(false);

  const loadRefs = useCallback(async () => {
    const sb = supabaseBrowser();
    const [m, a, i] = await Promise.all([
      sb.from("menu_items").select("id, name, price, recipe_confirmed, is_archived").order("name"),
      sb.from("pos_aliases").select("pos_name_norm, menu_item_id, ignore"),
      sb.from("pos_imports").select("id, created_at, location_id, period_label, report_total, lines_count, who:profiles!pos_imports_created_by_fkey(full_name)").order("created_at", { ascending: false }).limit(30),
    ]);
    setMenu((m.data ?? []) as MenuItem[]);
    setAliases(new Map(((a.data ?? []) as Alias[]).map((x) => [x.pos_name_norm, x])));
    setImports((i.data ?? []) as unknown as Imp[]);
    return { menu: (m.data ?? []) as MenuItem[], aliases: new Map(((a.data ?? []) as Alias[]).map((x) => [x.pos_name_norm, x])) };
  }, []);
  useEffect(() => { loadRefs(); }, [loadRefs]);

  const groups: Group[] = useMemo(() => {
    const g = new Map<string, Group>();
    for (const l of report?.lines ?? []) {
      const k = normName(l.pos_name);
      const e = g.get(k) ?? { key: k, name: l.pos_name, qty: 0, sum: 0 };
      e.qty += l.qty; e.sum += l.sum; g.set(k, e);
    }
    return [...g.values()];
  }, [report]);
  const unmapped = groups.filter((g) => !aliases.has(g.key));
  const mapped = groups.filter((g) => aliases.has(g.key));
  const activeMenu = menu.filter((m) => !m.is_archived);

  const runPreview = useCallback(async (r: PosReport, l: number) => {
    const { data, error } = await supabaseBrowser().rpc("pos_preview", { p_location: l, p_lines: r.lines });
    if (error) { toast(errText(error), "error"); return; }
    setPreview(data as Preview);
  }, [toast]);

  async function accept(r: PosReport) {
    if (!r.lines.length) { toast("Не нашёл таблицу «Акт реализации». Нужен «Итоговый отчёт» кассы.", "error"); return; }
    setReport(r); setPreview(null);
    if (r.location) setLoc(r.location);
    const refs = await loadRefs();
    const c: Record<string, string> = {};
    for (const l of r.lines) {
      const k = normName(l.pos_name);
      if (refs.aliases.has(k) || c[k]) continue;
      const s = suggestMenuItem(l.pos_name, refs.menu.filter((m) => !m.is_archived), l.qty ? l.sum / l.qty : undefined);
      c[k] = s ? s.id : CREATE;
    }
    setChoice(c);
    const stillUnmapped = r.lines.some((l) => !refs.aliases.has(normName(l.pos_name)));
    if (!stillUnmapped) runPreview(r, r.location ?? loc);
  }

  async function onFile(f: File | undefined) {
    if (!f) return;
    setBusy("read");
    try {
      const t = /\.pdf$/i.test(f.name) || f.type === "application/pdf" ? await pdfToText(await f.arrayBuffer()) : await f.text();
      await accept(parsePosText(t));
    } catch (e) { toast("Не удалось прочитать файл: " + errText(e), "error"); }
    setBusy(null);
  }

  async function saveMappings(keys: string[]) {
    const items = keys.map((k) => {
      const g = groups.find((x) => x.key === k)!;
      const v = choice[k];
      return v === IGNORE ? { pos_name: g.name, ignore: true }
        : v === CREATE ? { pos_name: g.name, create: true, price: g.qty ? Math.round(g.sum / g.qty) : null }
        : { pos_name: g.name, menu_item_id: v };
    });
    setBusy("map");
    const { error } = await supabaseBrowser().rpc("pos_aliases_save", { p_items: items });
    setBusy(null);
    if (error) return toast(errText(error), "error");
    toast(`Сопоставления сохранены (${items.length}). В следующий раз они подставятся сами.`);
    await loadRefs();
    if (report) runPreview(report, loc);
  }

  async function doImport() {
    if (!report?.period) return toast("В отчёте не найден период", "error");
    setBusy("import");
    const { data, error } = await supabaseBrowser().rpc("pos_import", { p_location: loc, p_period: report.period, p_report_total: report.reportTotal, p_lines: report.lines, p_report_location: report.location });
    setBusy(null); setAsk(false);
    if (error) return toast(errText(error), "error");
    const skipped = (data?.not_written_off ?? []) as string[];
    const short = (data?.shortages ?? []) as { product: string; qty: number }[];
    toast(`Готово: продажи за ${report.period.slice(0, 10)} проведены на ${locName(loc)}.` +
      (short.length ? ` В минус-лист: ${short.map((x) => `${x.product} ${fmtNum(x.qty)}`).join(", ")}.` : "") +
      (skipped.length ? ` Без рецептуры: ${skipped.length} блюд.` : ""), short.length || skipped.length ? "info" : "ok");
    setReport(null); setPreview(null); setText(""); loadRefs();
  }

  const shortages = (preview?.needs ?? []).filter((n) => Number(n.short) > 0);
  const already = report?.period ? imports.find((i) => i.location_id === loc && i.period_label === report.period) : undefined;
  const totalOk = report && report.reportTotal != null && Math.abs(report.reportTotal - report.linesTotal) < 1;

  const Select = ({ k }: { k: string }) => (
    <select className="input h-11 text-sm" value={choice[k] ?? aliases.get(k)?.menu_item_id ?? (aliases.get(k)?.ignore ? IGNORE : "")}
      onChange={(e) => setChoice({ ...choice, [k]: e.target.value })}>
      <option value="">— выберите блюдо —</option>
      <option value={CREATE}>➕ Создать новое блюдо с этим названием</option>
      <option value={IGNORE}>🚫 Не учитывать (ничего не списывать)</option>
      {activeMenu.map((m) => <option key={m.id} value={m.id}>{m.name}{m.price ? ` · ${fmtNum(m.price)} ₸` : ""}</option>)}
    </select>
  );

  if (!report) return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4">
        <p className="text-sm text-slate-600">Загрузите <b>«Итоговый отчёт»</b> из кассы (PDF). Сайт возьмёт таблицу «Акт реализации» и спишет продукты по рецептурам.</p>
        <label className={`btn-primary w-full cursor-pointer text-lg ${busy ? "opacity-50" : ""}`}>
          {busy === "read" ? "Читаю отчёт…" : "📄 Выбрать PDF отчёта кассы"}
          <input type="file" accept=".pdf,application/pdf,.txt,text/plain" className="hidden" disabled={!!busy} onChange={(e) => { onFile(e.target.files?.[0]); e.target.value = ""; }} />
        </label>
        {!paste ? <button className="w-full text-sm text-slate-500" onClick={() => setPaste(true)}>или вставить текст отчёта</button> : (
          <div className="space-y-2">
            <textarea className="input h-40 py-2 text-xs" placeholder="Скопируйте отчёт со страницы кассы (Ctrl+A, Ctrl+C) и вставьте сюда" value={text} onChange={(e) => setText(e.target.value)} />
            <button className="btn-secondary w-full" disabled={!text.trim()} onClick={() => accept(parsePosText(text))}>Разобрать текст</button>
          </div>
        )}
      </div>
      <ImportsList imports={imports} />
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="card space-y-3 p-4">
        <div className="flex items-start justify-between gap-2">
          <div>
            <div className="text-xs text-slate-500">Отчёт кассы за</div>
            <div className="text-lg font-bold">{report.period ?? "период не найден"}</div>
          </div>
          <button className="btn-secondary btn-sm" onClick={() => { setReport(null); setPreview(null); }}>Другой файл</button>
        </div>
        <Segmented value={loc} onChange={(v) => { setLoc(v); if (!unmapped.length) runPreview(report, v); }} options={LOCATIONS.map((l) => ({ value: l.id, label: l.name }))} />
        {!report.location && <p className="text-sm text-amber-700">Точка в отчёте не определена — проверьте выбор выше.</p>}
        {report.location && report.location !== loc && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">Это отчёт кассы {locName(report.location)}, а выбрана {locName(loc)}.</p>}
        {!totalOk && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">Сумма строк ({fmtMoney(report.linesTotal)}) не совпадает с «Итого» отчёта ({fmtMoney(report.reportTotal)}). Отчёт прочитан не полностью — выберите PDF ещё раз.</p>}
        <div className="grid grid-cols-3 gap-2 text-center">
          <div className="rounded-xl bg-slate-50 p-2"><div className="text-xs text-slate-500">Позиций</div><div className="font-bold">{report.lines.length}</div></div>
          <div className="rounded-xl bg-slate-50 p-2"><div className="text-xs text-slate-500">Кол-во</div><div className="font-bold">{fmtNum(report.lines.reduce((s, l) => s + l.qty, 0))}</div></div>
          <div className={`rounded-xl p-2 ${totalOk ? "bg-emerald-50" : "bg-amber-50"}`}><div className="text-xs text-slate-500">Сумма {totalOk ? "✓" : ""}</div><div className="font-bold">{fmtMoney(report.linesTotal)}</div></div>
        </div>
        {already && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">Этот отчёт уже загружен {fmtDateTime(already.created_at)} ({already.who?.full_name}). Повторно провести нельзя.</p>}
      </div>

      {unmapped.length > 0 && (
        <div className="card space-y-3 border-amber-300 p-4">
          <div>
            <h3 className="font-bold">Новые названия из кассы: {unmapped.length}</h3>
            <p className="text-sm text-slate-600">Укажите, какому блюду на сайте соответствует каждое. Это делается один раз — дальше сайт запомнит. Подсказки уже подставлены, проверьте их.</p>
          </div>
          {unmapped.map((g) => (
            <div key={g.key} className="rounded-xl bg-slate-50 p-2">
              <div className="mb-1 flex justify-between text-sm"><b>{g.name}</b><span className="text-slate-500">кол-во {fmtNum(g.qty)} · {fmtMoney(g.sum)}</span></div>
              <Select k={g.key} />
            </div>
          ))}
          <button className="btn-primary w-full" disabled={busy === "map" || unmapped.some((g) => !choice[g.key])} onClick={() => saveMappings(unmapped.map((g) => g.key))}>
            {busy === "map" ? "Сохраняем…" : `Сохранить сопоставления (${unmapped.length})`}
          </button>
        </div>
      )}

      {mapped.length > 0 && (
        <details className="card p-4">
          <summary className="cursor-pointer font-semibold">Распознано автоматически: {mapped.length} <span className="text-sm font-normal text-slate-500">(нажмите, чтобы проверить или изменить)</span></summary>
          <div className="mt-3 space-y-2">
            {mapped.map((g) => {
              const a = aliases.get(g.key)!;
              const changed = choice[g.key] !== undefined && choice[g.key] !== (a.ignore ? IGNORE : a.menu_item_id);
              return (
                <div key={g.key} className="rounded-xl bg-slate-50 p-2">
                  <div className="mb-1 flex justify-between text-sm"><b>{g.name}</b><span className="text-slate-500">кол-во {fmtNum(g.qty)}</span></div>
                  <Select k={g.key} />
                  {changed && <button className="btn-secondary btn-sm mt-1" onClick={() => saveMappings([g.key])}>Сохранить изменение</button>}
                </div>
              );
            })}
          </div>
        </details>
      )}

      {preview && unmapped.length === 0 && (
        <div className="card space-y-3 p-4">
          <h3 className="font-bold">Будет списано со склада {locName(loc)}</h3>
          {preview.needs.length === 0 ? <p className="text-sm text-slate-500">Ничего: ни у одного проданного блюда нет подтверждённой рецептуры.</p> : (
            <div className="overflow-x-auto">
              <table className="tbl">
                <thead><tr><th>Продукт</th><th className="text-right">Спишется</th><th className="text-right">Есть</th><th></th></tr></thead>
                <tbody>{preview.needs.map((n) => (
                  <tr key={n.product_id} className={Number(n.short) > 0 ? "bg-red-50" : ""}>
                    <td>{n.product_name}</td><td className="text-right tabular-nums">{fmtNum(n.need)} {n.unit_name}</td>
                    <td className="text-right tabular-nums">{fmtNum(n.available)}</td>
                    <td className="text-sm">{Number(n.short) > 0 ? <b className="text-red-700">не хватает {fmtNum(n.short)}</b> : "✓"}</td>
                  </tr>))}
                </tbody>
              </table>
            </div>
          )}
          {preview.not_written_off.length > 0 && (
            <details className="rounded-xl bg-amber-50 p-3 text-sm">
              <summary className="cursor-pointer">Не списываются — нет подтверждённой рецептуры: <b>{preview.not_written_off.length}</b></summary>
              <p className="mt-2 text-slate-700">{preview.not_written_off.join(", ")}</p>
              <p className="mt-1 text-slate-500">Продажа запишется, но продукты по этим блюдам не уменьшатся. Заполните и подтвердите их в «Рецептурах».</p>
            </details>
          )}
          {shortages.length > 0 && <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-900">По некоторым продуктам на складе меньше, чем продано. Продажи всё равно проведутся: остаток станет 0, а нехватка попадёт в <b>минус-лист</b> и закроется следующим приходом или инвентаризацией.</p>}
          <button className="btn-primary w-full text-lg" disabled={!!busy || !!already || !report.period || !totalOk || (!!report.location && report.location !== loc)} onClick={() => setAsk(true)}>
            Списать продукты по продажам
          </button>
          <ConfirmDialog open={ask} title="Провести отчёт кассы?" confirmLabel="Да, провести" busy={busy === "import"} onConfirm={doImport} onCancel={() => setAsk(false)}>
            <p className="text-lg"><b>{locName(loc)}</b></p>
            <p>Смена: {report.period}</p>
            <p>Сумма: <b>{fmtMoney(report.linesTotal)}</b>, позиций: {report.lines.length}</p>
            <p className="mt-2 text-sm text-slate-500">Повторно этот отчёт провести будет нельзя.</p>
          </ConfirmDialog>
        </div>
      )}
    </div>
  );
}

function ImportsList({ imports }: { imports: Imp[] }) {
  if (!imports.length) return null;
  return (
    <div>
      <h3 className="mb-2 font-bold">Загруженные отчёты</h3>
      <div className="card divide-y">
        {imports.map((i) => (
          <div key={i.id} className="flex flex-wrap items-center gap-x-3 px-4 py-3 text-sm">
            <b>{locName(i.location_id)}</b><span>{i.period_label}</span>
            <span className="ml-auto font-semibold">{fmtMoney(i.report_total)}</span>
            <span className="w-full text-xs text-slate-500">загрузил {i.who?.full_name} · {fmtDateTime(i.created_at)} · позиций {i.lines_count}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
