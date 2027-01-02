import type { TicketContent } from "@team-task-board/board-contracts/tickets";

// textareaと保存値の改行形式だけの差を無視する。実際の入力と保存時の比較元は書き換えない。
export function differentEdit(input: TicketContent | null, current: TicketContent) {
  if (!input) return null;
  if (input.title !== current.title || (input.dueDate ?? "") !== (current.dueDate ?? "")) return input;
  const description = (value: string | null) => (value ?? "").replace(/\r\n?/g, "\n");
  return description(input.description) === description(current.description) ? null : input;
}
