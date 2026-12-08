import "server-only";
import { createClient } from "@supabase/supabase-js";

// Клиент с секретным ключом. Работает ТОЛЬКО на сервере (server-only запрещает импорт в браузер).
export function supabaseAdmin() {
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!key) throw new Error("Не задан SUPABASE_SERVICE_ROLE_KEY в настройках сервера");
  return createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
}
