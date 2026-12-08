import { redirect } from "next/navigation";
import { getSession } from "@/lib/session";
import { LOCATIONS } from "@/lib/format";
import { chooseLocation, logout } from "../actions";

export default async function LocationPage() {
  const { user, profile, location } = await getSession();
  if (!user) redirect("/login");
  if (!profile || !profile.is_active) redirect("/blocked");
  return (
    <main className="min-h-dvh bg-slate-50 p-4">
      <div className="mx-auto max-w-md pt-8">
        <p className="text-slate-500">Здравствуйте, {profile.full_name}</p>
        <h1 className="mb-6 text-2xl font-bold">На какой точке вы сейчас работаете?</h1>
        <form action={chooseLocation} className="grid gap-3">
          {LOCATIONS.map((l) => (
            <button key={l.id} name="location" value={l.id}
              className={`card flex items-center justify-between p-5 text-left active:scale-[.99] ${location === l.id ? "ring-2 ring-brand-500" : ""}`}>
              <span>
                <span className="block text-2xl font-bold">{l.name.toUpperCase()}</span>
                <span className="text-slate-500">{l.address}</span>
              </span>
              <span className="text-3xl">→</span>
            </button>
          ))}
        </form>
        <p className="mt-4 text-sm text-slate-500">Все ваши операции будут записаны на выбранную точку. Сменить точку можно в любой момент вверху экрана.</p>
        <form action={logout} className="mt-8"><button className="btn-secondary w-full">Выйти из аккаунта</button></form>
      </div>
    </main>
  );
}
