"use client";
import { createContext, useCallback, useContext, useState } from "react";

type Kind = "ok" | "error" | "info";
type Action = { label: string; onClick: () => void };
type Toast = { id: number; kind: Kind; text: string; action?: Action };
const Ctx = createContext<(text: string, kind?: Kind, action?: Action) => void>(() => {});
export const useToast = () => useContext(Ctx);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const close = (id: number) => setItems((x) => x.filter((t) => t.id !== id));
  const push = useCallback((text: string, kind: Kind = "ok", action?: Action) => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, kind, text, action }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), action ? 12000 : kind === "error" ? 8000 : 4000);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="fixed inset-x-0 top-2 z-50 flex flex-col items-center gap-2 px-3 pointer-events-none no-print">
        {items.map((t) => (
          <div key={t.id} role="status"
            className={`pointer-events-auto flex w-full max-w-md items-center gap-3 rounded-xl px-4 py-3 text-base font-medium shadow-lg ${
              t.kind === "ok" ? "bg-emerald-600 text-white" : t.kind === "error" ? "bg-red-600 text-white" : "bg-slate-800 text-white"}`}>
            <span className="flex-1" onClick={() => close(t.id)}>{t.kind === "ok" ? "✓ " : t.kind === "error" ? "⚠ " : ""}{t.text}</span>
            {t.action && (
              <button className="shrink-0 rounded-lg bg-white/20 px-3 py-2 text-sm font-bold" onClick={() => { close(t.id); t.action!.onClick(); }}>
                {t.action.label}
              </button>
            )}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
