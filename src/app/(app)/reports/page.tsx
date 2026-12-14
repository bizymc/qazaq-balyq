import { requireUser } from "@/lib/session";
import Reports from "./Reports";
export default async function Page() { await requireUser(["owner", "manager", "viewer"]); return <Reports />; }
