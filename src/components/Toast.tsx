"use client";
import { createContext, useCallback, useContext, useState } from "react";

type Kind = "ok" | "error" | "info";
type Toast = { id: number; kind: Kind; text: string };
const Ctx = createContext<(text: string, kind?: Kind) => void>(() => {});
export const useToast = () => useContext(Ctx);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [items, setItems] = useState<Toast[]>([]);
  const push = useCallback((text: string, kind: Kind = "ok") => {
    const id = Date.now() + Math.random();
    setItems((x) => [...x, { id, kind, text }]);
    setTimeout(() => setItems((x) => x.filter((t) => t.id !== id)), kind === "error" ? 7000 : 3500);
  }, []);
  return (
    <Ctx.Provider value={push}>
      {children}
      <div className="fixed inset-x-0 top-2 z-50 flex flex-col items-center gap-2 px-3 pointer-events-none no-print">
        {items.map((t) => (
          <div key={t.id} role="status"
            className={`pointer-events-auto max-w-md w-full rounded-xl px-4 py-3 text-sm font-medium shadow-lg ${
              t.kind === "ok" ? "bg-emerald-600 text-white" : t.kind === "error" ? "bg-red-600 text-white" : "bg-slate-800 text-white"}`}
            onClick={() => setItems((x) => x.filter((i) => i.id !== t.id))}>
            {t.kind === "ok" ? "✓ " : t.kind === "error" ? "⚠ " : ""}{t.text}
          </div>
        ))}
      </div>
    </Ctx.Provider>
  );
}
