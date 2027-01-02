import { EDIT_FIELDS } from "@team-task-board/board-contracts/tickets";
import type { RequestDetail } from "@team-task-board/board-contracts/requests";

export function retainDraft(request: RequestDetail) {
  return request.mine && (request.status === "returned" || request.status === "pending");
}

// 無効化された欄からは読み直せない。送信済みなら送った値をそのまま使う。
export function readDraft(form: HTMLFormElement | null, sent: FormData | null) {
  if (sent) return sent;
  if (!form || form.querySelector("fieldset:disabled")) return null;
  const input = new FormData(form);
  const changed = EDIT_FIELDS.some(name => {
    const field = form.elements.namedItem(name);
    return (field instanceof HTMLInputElement || field instanceof HTMLTextAreaElement) && field.value !== field.defaultValue;
  });
  const hasFile = input.getAll("attachments").some(file => file instanceof File && file.name);
  if (!hasFile) input.delete("attachments");
  return changed || hasFile || input.has("remove") ? input : null;
}
