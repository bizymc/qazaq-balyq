import { requireUser } from "@/lib/session";
import MenuEditor from "./MenuEditor";
export default async function Page() { await requireUser(["owner"]); return <MenuEditor />; }
