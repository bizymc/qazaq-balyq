"use server";
import { revalidatePath } from "next/cache";
import { requireUser } from "@/lib/session";
import { supabaseAdmin } from "@/lib/supabase/admin";
import type { Role } from "@/lib/types";

const domain = () => process.env.NEXT_PUBLIC_LOGIN_DOMAIN || "staff.qazaqbalyq.kz";
type Result = { ok: true } | { ok: false, error: string };

export async function createEmployee(input: { login: string; fullName: string; password: string; role: Role; canInventory: boolean }): Promise<Result> {
  await requireUser(["owner"], { needLocation: false }); // проверка прав на сервере
  const login = input.login.trim().toLowerCase();
  if (!/^[a-z0-9._-]{3,32}$/.test(login)) return { ok: false, error: "Логин: 3–32 символа, латиница, цифры, точка, дефис" };
  if (input.password.length < 8) return { ok: false, error: "Пароль — минимум 8 символов" };
  if (!input.fullName.trim()) return { ok: false, error: "Введите имя сотрудника" };
  if (!["owner", "manager", "worker", "viewer"].includes(input.role)) return { ok: false, error: "Неверная роль" };
  const admin = supabaseAdmin();
  const { data, error } = await admin.auth.admin.createUser({ email: `${login}@${domain()}`, password: input.password, email_confirm: true });
  if (error || !data.user) {
    return { ok: false, error: /already|exists|registered/i.test(error?.message ?? "") ? "Такой логин уже занят" : error?.message ?? "Ошибка" };
  }
  const { error: pErr } = await admin.from("profiles").insert({
    id: data.user.id, login, full_name: input.fullName.trim(), role: input.role, can_inventory: input.role === "owner" || input.role === "manager" || (input.role === "worker" && input.canInventory),
  });
  if (pErr) { await admin.auth.admin.deleteUser(data.user.id); return { ok: false, error: pErr.message }; }
  revalidatePath("/employees");
  return { ok: true };
}

export async function resetPassword(userId: string, password: string): Promise<Result> {
  await requireUser(["owner"], { needLocation: false });
  if (password.length < 8) return { ok: false, error: "Пароль — минимум 8 символов" };
  const { error } = await supabaseAdmin().auth.admin.updateUserById(userId, { password });
  return error ? { ok: false, error: error.message } : { ok: true };
}

export async function setBlocked(userId: string, blocked: boolean): Promise<Result> {
  const { profile } = await requireUser(["owner"], { needLocation: false });
  if (userId === profile.id) return { ok: false, error: "Нельзя заблокировать себя" };
  // бан в Supabase Auth — разлогинивает сотрудника на всех устройствах
  const { error } = await supabaseAdmin().auth.admin.updateUserById(userId, { ban_duration: blocked ? "876000h" : "none" });
  return error ? { ok: false, error: error.message } : { ok: true };
}
