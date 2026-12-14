"use client";
import Link from "next/link";

export function PageTitle({ title, subtitle, back = "/" }: { title: string; subtitle?: string; back?: string | null }) {
  return (
    <div className="mb-4 flex items-start gap-3">
      {back !== null && (
        <Link href={back} className="no-print mt-0.5 grid h-10 w-10 shrink-0 place-items-center rounded-xl border border-slate-300 bg-white text-xl" aria-label="Назад">←</Link>
      )}
      <div>
        <h1 className="text-2xl font-bold leading-tight">{title}</h1>
        {subtitle && <p className="text-sm text-slate-500">{subtitle}</p>}
      </div>
    </div>
  );
}

export function Field({ label, children, hint }: { label: string; children: React.ReactNode; hint?: string }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
    </label>
  );
}

export function Segmented<T extends string | number>({ value, options, onChange }: {
  value: T; options: { value: T; label: string }[]; onChange: (v: T) => void;
}) {
  return (
    <div className="grid gap-2" style={{ gridTemplateColumns: `repeat(${options.length}, minmax(0,1fr))` }}>
      {options.map((o) => (
        <button type="button" key={String(o.value)} onClick={() => onChange(o.value)}
          className={`h-12 rounded-xl border font-semibold ${o.value === value ? "bg-cocoa-900 border-cocoa-900 text-white" : "bg-white border-slate-300 text-slate-700"}`}>
          {o.label}
        </button>
      ))}
    </div>
  );
}

export function Empty({ text }: { text: string }) {
  return <div className="rounded-2xl border border-dashed border-slate-300 p-6 text-center text-slate-500">{text}</div>;
}

export function Spinner() {
  return <div className="py-8 text-center text-slate-400">Загрузка…</div>;
}

/** Окно подтверждения крупным шрифтом (вместо системного confirm) */
export function ConfirmDialog({ open, title, children, confirmLabel = "Да, подтвердить", danger = false, busy = false, onConfirm, onCancel }: {
  open: boolean; title: string; children?: React.ReactNode; confirmLabel?: string; danger?: boolean; busy?: boolean;
  onConfirm: () => void; onCancel: () => void;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-40 flex items-end justify-center bg-black/50 p-3 sm:items-center" onClick={onCancel}>
      <div className="w-full max-w-md rounded-2xl bg-white p-5 shadow-xl" onClick={(e) => e.stopPropagation()}>
        <h2 className="mb-3 text-xl font-bold">{title}</h2>
        <div className="mb-5 text-base text-slate-700">{children}</div>
        <div className="grid grid-cols-2 gap-2">
          <button className="btn-secondary" onClick={onCancel} disabled={busy}>Назад</button>
          <button className={danger ? "btn-danger" : "btn-primary"} onClick={onConfirm} disabled={busy}>{busy ? "…" : confirmLabel}</button>
        </div>
      </div>
    </div>
  );
}

/** Текущая точка крупно — меняется только в шапке */
export function CurrentLocation({ name }: { name: string }) {
  return (
    <div className="flex items-center justify-between rounded-xl bg-cocoa-900 px-4 py-3 text-white">
      <span className="text-sm opacity-80">Точка</span>
      <span className="text-lg font-black tracking-wide">📍 {name.toUpperCase()}</span>
    </div>
  );
}
