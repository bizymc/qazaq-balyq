"use client";
import { useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";

export default function LoginPage() {
  const [login, setLogin] = useState("");
  const [password, setPassword] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setErr(null);
    const l = login.trim().toLowerCase();
    const email = l.includes("@") ? l : `${l}@${process.env.NEXT_PUBLIC_LOGIN_DOMAIN || "staff.qazaqbalyq.kz"}`;
    const { error } = await supabaseBrowser().auth.signInWithPassword({ email, password });
    if (error) {
      setErr(/Invalid login/i.test(error.message) ? "Неверный логин или пароль" : error.message);
      setBusy(false);
      return;
    }
    window.location.href = "/location";
  }

  return (
    <main className="min-h-dvh grid place-items-center bg-cocoa-900 p-4">
      <form onSubmit={submit} className="w-full max-w-sm rounded-3xl bg-white p-6 shadow-xl">
        <div className="mb-6 text-center">
          <div className="mx-auto mb-3 grid h-16 w-16 place-items-center rounded-full bg-cocoa-900 text-xl font-black text-brand-500">QB</div>
          <h1 className="text-2xl font-bold">Qazaq Balyq</h1>
          <p className="text-slate-500">Складской учёт · Navoi и Esenjan</p>
        </div>
        <label className="label" htmlFor="login">Логин</label>
        <input id="login" className="input mb-3" autoCapitalize="none" autoCorrect="off" autoComplete="username"
          value={login} onChange={(e) => setLogin(e.target.value)} required />
        <label className="label" htmlFor="pass">Пароль</label>
        <input id="pass" type="password" className="input mb-4" autoComplete="current-password"
          value={password} onChange={(e) => setPassword(e.target.value)} required />
        {err && <p className="mb-3 rounded-xl bg-red-50 p-3 text-sm text-red-700">{err}</p>}
        <button className="btn-primary w-full" disabled={busy}>{busy ? "Входим…" : "Войти"}</button>
      </form>
    </main>
  );
}
