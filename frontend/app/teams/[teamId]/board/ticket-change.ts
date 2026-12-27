import type { TicketContent, TicketDetail, WorkStatus } from "@team-task-board/board-contracts/tickets";
import { matchesAssignee, type AssigneeFilter } from "./board-view";
import {
  sendArchiveChange, sendAssignmentChange, sendAttachmentChange, sendStatusChange, sendTicketEdit,
  type AttachmentChange,
} from "./ticket-api";

export type Change =
  | { type: "archive" }
  | { type: "attachment"; change: AttachmentChange }
  | { type: "edit"; changes: TicketContent }
  | { type: "status"; next: WorkStatus }
  | { type: "assignment"; next: string | null };

export function submitChange(teamId: string, ticket: TicketDetail, change: Change) {
  const { id, title, description, dueDate, assigneeEmployeeId } = ticket;
  switch (change.type) {
    case "archive":
      return sendArchiveChange(teamId, id, ticket.archivedAt);
    case "attachment":
      return sendAttachmentChange(teamId, id, change.change);
    case "status":
      return sendStatusChange(teamId, ticket, change.next);
    case "edit":
      return sendTicketEdit(teamId, id, {
        expected: { title, description, dueDate },
        changes: change.changes,
      });
    case "assignment":
      return sendAssignmentChange(teamId, id, {
        expectedAssigneeEmployeeId: assigneeEmployeeId,
        assigneeEmployeeId: change.next,
      });
  }
}

type Notice = { error: boolean; text: string; draft?: TicketContent };

// ドラッグと詳細で同じ再開結果を伝える。競合や通常の担当変更には表示しない。
export function releaseNotice(
  previous: Pick<TicketDetail, "workStatus" | "assigneeEmployeeId">, current: TicketDetail, status: number,
) {
  return status === 200 && previous.workStatus === "done" && previous.assigneeEmployeeId &&
    current.assigneeEmployeeId === null && current.events.at(-2)?.eventType === "unassigned"
    ? " 担当者がチームを離れていたため未割当に戻しました。" : "";
}

// 操作に成功した場合も競合した場合も、応答で確定した値を案内する。
export function changeNotice(
  change: Exclude<Change, { type: "attachment" }>, ticket: TicketDetail, status: number,
  statusLabels: Record<string, string>, viewerEmployeeId: string, filter: AssigneeFilter,
): Notice {
  if (change.type === "archive") {
    const conflict = status === 409;
    const archived = ticket.archivedAt !== null;
    return {
      error: conflict,
      text: conflict
        ? `アーカイブ状態が変更されました。現在は${archived ? "アーカイブ済み" : "解除済み"}です。`
        : archived ? "アーカイブしました。アーカイブ一覧で確認できます。"
          : ticket.workStatus === "done"
            ? "アーカイブを解除しました。完了済み一覧で確認できます。"
            : `アーカイブを解除しました。現在は「${statusLabels[ticket.workStatus]}」です。`,
    };
  }
  if (change.type === "edit") {
    if (status === 409) {
      return {
        error: true,
        text: "ほかの人が先に編集したため保存できませんでした。最新の内容を表示しています。",
        draft: change.changes,
      };
    } else {
      return { error: false, text: "チケットを保存しました。" };
    }
  }

  if (change.type === "status") {
    const label = statusLabels[ticket.workStatus];
    const conflict = status === 409 || ticket.workStatus !== change.next;
    return {
      error: conflict,
      text: conflict
        ? `担当者またはステータスが変わりました。現在は「${label}」です。`
        : `ステータスを「${label}」に変更しました。`,
    };
  }

  const next = change.next;
  if (status === 409 || ticket.assigneeEmployeeId !== next) {
    const name = ticket.assigneeEmployeeId ? ticket.assigneeName ?? "氏名未取得" : "未割当";
    return { error: true, text: `ほかの人が担当者を変更しました。現在の担当者は「${name}」です。` };
  }
  const mine = next === viewerEmployeeId;
  let text = mine ? "自分の担当になりました。" : next ? "担当者を変更しました。" : "未割当に戻しました。";
  if (!matchesAssignee(next, filter, viewerEmployeeId)) {
    const destination = mine ? "自分の担当" : next ? "すべて" : "未割当";
    text += `現在の絞り込みの対象外です。「${destination}」で確認できます。`;
  }
  return { error: false, text };
}
