"use client";
import { useEffect, useState } from "react";
import { supabaseBrowser } from "@/lib/supabase/client";
import { useApp } from "@/components/AppContext";
import { HistoryFilters, HistoryList, useHistory, type HistoryFilter } from "@/components/History";
import { PageTitle } from "@/components/ui";

export default function HistoryPage() {
  const { profile } = useApp();
  const [f, setF] = useState<HistoryFilter>(() => {
    if (typeof window === "undefined") return {};
    const u = new URLSearchParams(window.location.search).get("user");
    return u ? { userId: u } : {};
  });
  const [users, setUsers] = useState<{ id: string; full_name: string }[]>([]);
  useEffect(() => { supabaseBrowser().from("profiles").select("id, full_name").order("full_name").then(({ data }) => setUsers(data ?? [])); }, []);
  const h = useHistory(f);
  return (
    <div>
      <PageTitle title="🕘 История операций" subtitle={profile.role === "worker" ? "Записи нельзя удалить или изменить" : "Единый журнал обеих точек"} />
      <HistoryFilters f={f} setF={setF} users={users} />
      <HistoryList {...h} />
    </div>
  );
}
