"use client";
import { supabaseBrowser } from "@/lib/supabase/client";
import { errText, newRequestId } from "@/lib/format";
import { useToast } from "./Toast";

/** Отмена ошибочного прихода/расхода: создаёт обратную операцию (запись не удаляется) */
export function useUndo(onDone?: () => void) {
  const toast = useToast();
  return async (operationId: string) => {
    const { error } = await supabaseBrowser().rpc("op_reverse", { p_request_id: newRequestId(), p_operation: operationId, p_comment: null });
    if (error) return toast(errText(error), "error");
    toast("Операция отменена. В истории осталась запись об отмене.", "info");
    onDone?.();
  };
}
