import Link from "next/link";
import { requireUser } from "@/lib/session";
import { ROLE_LABEL } from "@/lib/format";
import { logout } from "../actions";

const MAIN = [
  { href: "/receipt", icon: "📥", title: "Приход", desc: "Поступил товар" },
  { href: "/transfer", icon: "🔄", title: "Перемещение", desc: "Navoi ⇄ Esenjan" },
  { href: "/expense", icon: "📤", title: "Расход", desc: "Приготовление, порча" },
  { href: "/inventory", icon: "📋", title: "Инвентаризация", desc: "Пересчёт остатков" },
  { href: "/stock", icon: "📦", title: "Остатки", desc: "Что есть на точках" },
  { href: "/history", icon: "🕘", title: "История", desc: "Все операции" },
];
const EXTRA = [
  { href: "/sales", icon: "🧾", title: "Продажи", desc: "Отчёт кассы PDF" },
  { href: "/processing", icon: "🔪", title: "Обработка", desc: "Очистка рыбы, выход" },
];
const OWNER = [
  { href: "/dashboard", icon: "📊", title: "Dashboard", desc: "Обе точки сразу", roles: ["owner", "manager", "viewer"] },
  { href: "/reports", icon: "📑", title: "Отчёты", desc: "Excel, CSV, PDF", roles: ["owner", "manager", "viewer"] },
  { href: "/products", icon: "🐟", title: "Все продукты", desc: "Каталог", roles: ["owner"] },
  { href: "/menu", icon: "🍽", title: "Рецептуры", desc: "Меню, сеты, нормы", roles: ["owner"] },
  { href: "/employees", icon: "👥", title: "Сотрудники", desc: "Аккаунты и роли", roles: ["owner"] },
  { href: "/settings", icon: "⚙️", title: "Настройки", desc: "Категории, нач. остатки", roles: ["owner", "manager"] },
];

export default async function Home() {
  const { profile, location, supabase } = await requireUser();
  const { count } = await supabase.from("transfers").select("id", { count: "exact", head: true })
    .eq("to_location_id", location!).in("status", ["sent", "in_transit"]);
  const owner = OWNER.filter((t) => t.roles.includes(profile.role));
  const viewer = profile.role === "viewer";
  // семья: только просмотр и отчёт кассы, без кнопок склада
  const main = viewer ? MAIN.filter((t) => ["/stock", "/history"].includes(t.href)) : MAIN;
  const extra = viewer ? EXTRA.filter((t) => t.href === "/sales") : EXTRA;
  const Tile = ({ t, badge }: { t: { href: string; icon: string; title: string; desc: string }; badge?: number }) => (
    <Link href={t.href} className="card relative flex flex-col gap-1 p-4 active:scale-[.98] sm:p-5">
      <span className="text-3xl">{t.icon}</span>
      <span className="text-lg font-bold leading-tight">{t.title}</span>
      <span className="text-xs text-slate-500">{t.desc}</span>
      {!!badge && <span className="absolute right-3 top-3 rounded-full bg-red-600 px-2 py-0.5 text-xs font-bold text-white">{badge} входящих</span>}
    </Link>
  );
  return (
    <div>
      <p className="mb-4 text-slate-500">{profile.full_name} · {ROLE_LABEL[profile.role]}</p>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {viewer && <Tile t={{ href: "/sales", icon: "📄", title: "Загрузить отчёт кассы", desc: "Каждый день после смены" }} />}
        {main.map((t) => <Tile key={t.href} t={t.href === "/transfer" && count ? { ...t, href: "/transfer?tab=incoming" } : t} badge={t.href === "/transfer" ? count ?? 0 : undefined} />)}
      </div>
      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-3">
        {extra.filter((t) => !viewer).map((t) => <Tile key={t.href} t={t} />)}
      </div>
      {owner.length > 0 && (
        <>
          <h2 className="mb-2 mt-6 text-sm font-semibold uppercase tracking-wide text-slate-500">Управление</h2>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{owner.map((t) => <Tile key={t.href} t={t} />)}</div>
        </>
      )}
      <form action={logout} className="mt-8 sm:hidden"><button className="btn-secondary w-full">Выйти</button></form>
    </div>
  );
}
