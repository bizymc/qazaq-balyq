"use client";
import { UNITS, compatibleUnits } from "@/lib/format";

export function QtyInput({ baseUnit, qty, unit, onQty, onUnit, label = "Количество", autoFocus = true }: {
  baseUnit: string; qty: string; unit: string; onQty: (v: string) => void; onUnit: (u: string) => void; label?: string; autoFocus?: boolean;
}) {
  const units = compatibleUnits(baseUnit);
  return (
    <div>
      <span className="label">{label}</span>
      <div className="flex gap-2">
        <input className="input text-xl font-semibold" inputMode="decimal" placeholder="0" value={qty} autoFocus={autoFocus}
          onChange={(e) => onQty(e.target.value.replace(/[^\d.,]/g, ""))} />
        {units.map((u) => (
          <button type="button" key={u} onClick={() => onUnit(u)}
            className={`h-12 min-w-14 rounded-xl border px-3 font-semibold ${unit === u ? "bg-cocoa-900 border-cocoa-900 text-white" : "bg-white border-slate-300"}`}>
            {UNITS[u].name}
          </button>
        ))}
      </div>
    </div>
  );
}
