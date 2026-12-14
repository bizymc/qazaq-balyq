import { requireUser } from "@/lib/session";
import Dashboard from "./Dashboard";
export default async function Page() { await requireUser(["owner", "manager", "viewer"]); return <Dashboard />; }
