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
