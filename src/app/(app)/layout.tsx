import Link from "next/link";
import { requireUser } from "@/lib/session";
import { locName, ROLE_LABEL } from "@/lib/format";
import { AppProvider } from "@/components/AppContext";
import { logout } from "../actions";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const { profile, location } = await requireUser();
  return (
    <AppProvider profile={profile} location={location!}>
      <header className="no-print sticky top-0 z-30 bg-cocoa-900 text-white" style={{ paddingTop: "env(safe-area-inset-top)" }}>
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-3 px-4">
          <Link href="/" className="font-black tracking-tight"><span className="text-brand-500">QAZAQ</span> BALYQ</Link>
          <Link href="/location" className="ml-auto rounded-full bg-brand-500 px-3 py-1.5 text-sm font-bold">
            📍 {locName(location).toUpperCase()} <span className="opacity-80">· сменить</span>
          </Link>
          <form action={logout} className="hidden sm:block">
            <button className="text-sm text-white/70 hover:text-white" title={`${profile.full_name} · ${ROLE_LABEL[profile.role]}`}>Выйти</button>
          </form>
        </div>
      </header>
      <main className="mx-auto max-w-6xl p-4 pb-24">{children}</main>
    </AppProvider>
  );
}
