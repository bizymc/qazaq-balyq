import { requireUser } from "@/lib/session";
import Products from "./Products";
export default async function Page() { await requireUser(["owner"]); return <Products />; }
