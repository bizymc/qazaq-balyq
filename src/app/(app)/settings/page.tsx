import { requireUser } from "@/lib/session";
import Settings from "./Settings";
export default async function Page() { const { profile } = await requireUser(["owner", "manager"]); return <Settings isOwner={profile.role === "owner"} />; }
