import "server-only";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { supabaseServer } from "./supabase/server";
import type { LocationId, Profile, Role } from "./types";

export const LOCATION_COOKIE = "qb_location";

export async function getSession() {
  const supabase = await supabaseServer();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { supabase, user: null, profile: null, location: null };
  const { data: profile } = await supabase
    .from("profiles")
    .select("id, login, full_name, role, is_active, can_inventory, current_location_id")
    .eq("id", user.id)
    .maybeSingle<Profile>();
  const c = (await cookies()).get(LOCATION_COOKIE)?.value;
  const location = c === "1" || c === "2" ? (Number(c) as LocationId) : null;
  return { supabase, user, profile, location };
}

/** Проверка на сервере: пользователь вошёл, активен, выбрал точку и имеет нужную роль */
export async function requireUser(roles?: Role[], opts: { needLocation?: boolean } = { needLocation: true }) {
  const s = await getSession();
  if (!s.user) redirect("/login");
  if (!s.profile || !s.profile.is_active) redirect("/blocked");
  if (opts.needLocation !== false && !s.location) redirect("/location");
  if (roles && !roles.includes(s.profile.role)) redirect("/");
  return s as typeof s & { profile: Profile };
}
