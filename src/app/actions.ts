"use server";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { supabaseServer } from "@/lib/supabase/server";
import { LOCATION_COOKIE } from "@/lib/session";

export async function chooseLocation(formData: FormData) {
  const loc = Number(formData.get("location"));
  if (loc !== 1 && loc !== 2) throw new Error("Неизвестная точка");
  const supabase = await supabaseServer();
  const { error } = await supabase.rpc("set_current_location", { p_location: loc });
  if (error) throw new Error(error.message);
  (await cookies()).set(LOCATION_COOKIE, String(loc), {
    httpOnly: false, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", maxAge: 60 * 60 * 16,
  });
  redirect("/");
}

export async function logout() {
  const supabase = await supabaseServer();
  await supabase.auth.signOut();
  (await cookies()).delete(LOCATION_COOKIE);
  redirect("/login");
}
