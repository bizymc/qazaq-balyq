export const LOCATIONS = [
  { id: 1 as const, code: "NAVOI", name: "Navoi", address: "ул. Навои, 198/2" },
  { id: 2 as const, code: "ESENJAN", name: "Esenjan", address: "ул. Есенжанова, 56" },
];
export const locName = (id: number | null | undefined) => LOCATIONS.find((l) => l.id === id)?.name ?? "—";

export const UNITS: Record<string, { name: string; dim: string; factor: number }> = {
  kg: { name: "кг", dim: "mass", factor: 1 },
  g: { name: "г", dim: "mass", factor: 0.001 },
  l: { name: "л", dim: "volume", factor: 1 },
  ml: { name: "мл", dim: "volume", factor: 0.001 },
  pcs: { name: "шт", dim: "count", factor: 1 },
  portion: { name: "порц", dim: "portion", factor: 1 },
  pack: { name: "уп", dim: "pack", factor: 1 },
};
export const BASE_UNITS = ["kg", "l", "pcs", "portion", "pack"];
/** единицы, в которых можно ввести количество для продукта с базовой единицей base */
export const compatibleUnits = (base: string) =>
  Object.keys(UNITS).filter((u) => UNITS[u].dim === UNITS[base]?.dim);
export const toBase = (qty: number, unit: string, base: string) =>
  (qty * UNITS[unit].factor) / UNITS[base].factor;

/** «2,5» и «2.5» → 2.5; пусто/ошибка → NaN */
export const parseNum = (s: string) => Number(String(s).replace(/\s/g, "").replace(",", "."));

const nf = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 3 });
export const fmtNum = (n: number | null | undefined) => (n == null ? "—" : nf.format(Number(n)));
export const fmtQty = (n: number | null | undefined, unit?: string) =>
  n == null ? "—" : `${nf.format(Number(n))}${unit ? " " + unit : ""}`;
export const fmtMoney = (n: number | null | undefined) =>
  n == null ? "—" : new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 0 }).format(Number(n)) + " ₸";

const TZ = "Asia/Almaty";
export const fmtDateTime = (s: string) =>
  new Date(s).toLocaleString("ru-RU", { timeZone: TZ, day: "2-digit", month: "2-digit", year: "2-digit", hour: "2-digit", minute: "2-digit" });
export const fmtDate = (s: string) => new Date(s).toLocaleDateString("ru-RU", { timeZone: TZ });
export const fmtTime = (s: string) => new Date(s).toLocaleTimeString("ru-RU", { timeZone: TZ, hour: "2-digit", minute: "2-digit" });
/** начало дня по Алматы в ISO (для фильтров «с даты») */
export const almatyDayStartISO = (yyyyMmDd: string) => new Date(`${yyyyMmDd}T00:00:00+05:00`).toISOString();
export const almatyDayEndISO = (yyyyMmDd: string) => new Date(`${yyyyMmDd}T23:59:59.999+05:00`).toISOString();
export const todayAlmaty = () => new Date().toLocaleDateString("sv-SE", { timeZone: TZ });

export const MOVEMENT_LABEL: Record<string, string> = {
  initial: "Начальный остаток",
  receipt: "Приход",
  expense: "Расход",
  transfer_out: "Перемещение: отправлено",
  transfer_in: "Перемещение: принято",
  transfer_cancel: "Перемещение: отмена (возврат)",
  inventory_adjust: "Инвентаризация: корректировка",
  sale: "Продажа (по рецептуре)",
  processing_out: "Обработка: списано сырьё",
  processing_in: "Обработка: получен продукт",
  shortage_settle: "Погашение недостачи по продажам",
  reversal: "Отмена ошибочной операции",
};
export const REASON_LABEL: Record<string, string> = {
  cooking: "Приготовление",
  spoilage: "Порча",
  writeoff: "Списание",
  other: "Другое",
};
export const STATUS_LABEL: Record<string, string> = {
  created: "Создано",
  sent: "Отправлено",
  in_transit: "В пути",
  received: "Получено",
  partial: "Частично получено",
  discrepancy: "Расхождение",
  cancelled: "Отменено",
};
export const STATUS_COLOR: Record<string, string> = {
  created: "bg-slate-100 text-slate-700",
  sent: "bg-blue-100 text-blue-800",
  in_transit: "bg-amber-100 text-amber-800",
  received: "bg-emerald-100 text-emerald-800",
  partial: "bg-orange-100 text-orange-800",
  discrepancy: "bg-red-100 text-red-800",
  cancelled: "bg-slate-200 text-slate-600",
};
export const ROLE_LABEL: Record<string, string> = { owner: "Владелец", manager: "Менеджер", worker: "Сотрудник", viewer: "Семья (просмотр + касса)" };

/** понятный текст ошибки из Supabase/PostgreSQL */
export function errText(e: unknown): string {
  const m = (e as { message?: string })?.message ?? String(e);
  if (/Failed to fetch|NetworkError|network/i.test(m)) return "Нет связи с сервером. Проверьте интернет и попробуйте ещё раз.";
  if (/JWT|not authenticated/i.test(m)) return "Сессия истекла. Войдите заново.";
  if (/duplicate key.*products_name/i.test(m)) return "Такой продукт уже есть в каталоге.";
  if (/duplicate key/i.test(m)) return "Такая запись уже существует.";
  return m.replace(/^ERROR:\s*/, "");
}

export const newRequestId = () =>
  typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "10000000-1000-4000-8000-100000000000".replace(/[018]/g, (c) =>
        (Number(c) ^ (Math.random() * 16) >> (Number(c) / 4)).toString(16));
