import { requireUser } from "@/lib/session";
import Employees from "./Employees";
import type { Profile } from "@/lib/types";
export default async function Page() {
  const { supabase, profile } = await requireUser(["owner"]);
  const { data } = await supabase.from("profiles").select("id, login, full_name, role, is_active, can_inventory, current_location_id").order("full_name");
  return <Employees initial={(data ?? []) as Profile[]} meId={profile.id} />;
}
