"use client";
import { createContext, useContext } from "react";
import type { LocationId, Profile } from "@/lib/types";

const Ctx = createContext<{ profile: Profile; location: LocationId } | null>(null);
export function AppProvider({ profile, location, children }: { profile: Profile; location: LocationId; children: React.ReactNode }) {
  return <Ctx.Provider value={{ profile, location }}>{children}</Ctx.Provider>;
}
export function useApp() {
  const v = useContext(Ctx);
  if (!v) throw new Error("useApp вне AppProvider");
  return v;
}
