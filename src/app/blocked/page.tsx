import { logout } from "../actions";
export default function Blocked() {
  return (
    <main className="min-h-dvh grid place-items-center p-4">
      <div className="card max-w-sm p-6 text-center">
        <h1 className="mb-2 text-xl font-bold">Доступ закрыт</h1>
        <p className="mb-4 text-slate-600">Ваш аккаунт заблокирован или ещё не настроен. Обратитесь к владельцу.</p>
        <form action={logout}><button className="btn-secondary w-full">Выйти</button></form>
      </div>
    </main>
  );
}
