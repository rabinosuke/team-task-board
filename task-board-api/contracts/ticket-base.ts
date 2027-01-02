import { isUuid } from "@team-task-board/validation";
import { isStoredDueDate } from "./ticket-content";

// DBと通信に使う作業フェーズのコード。列の表示順はボードAPIが決める。
export const WORK_STATUSES = ["todo", "in_progress", "done"] as const;
export type WorkStatus = (typeof WORK_STATUSES)[number];
// ボードの列と、一覧から開いた詳細・履歴で同じ表示名を使う。
export const WORK_STATUS_LABELS: Record<WorkStatus, string> = {
  todo: "未着手",
  in_progress: "作業中",
  done: "完了",
};

// チケットの起票権限を表す型。
export type TicketPermissions = {
  // 直接起票・承認申請・起票不可の3種類。
  mode: "direct" | "request" | "forbidden";

  // 担当者を指定できるか。
  canAssign: boolean;
};

// 担当者の選択欄に表示する社員1人分の情報。
export type AssigneeOption = {

  // 選択したときに送信する社員の内部ID。
  employeeId: string;

  // 選択欄に表示する氏名。
  fullName: string;
};

// APIから受け取った担当者候補の形式を確認する。
export function isAssigneeOption(
  value: unknown,
): value is AssigneeOption {
  return (
    value !== null &&
    typeof value === "object" &&
    "employeeId" in value &&
    isUuid(value.employeeId) &&
    "fullName" in value &&
    typeof value.fullName === "string"
  );
}

// 起票・承認・詳細で同じ内部IDを二度選べないようにする。現在の担当者も候補から除く。
export function isAssigneeOptions(value: unknown, current: string | null = null): value is AssigneeOption[] {
  if (!Array.isArray(value)) return false;
  const ids = new Set<string>();
  if (current) ids.add(current.toLowerCase());
  for (const option of value) {
    if (!isAssigneeOption(option)) return false;
    const id = option.employeeId.toLowerCase();
    if (ids.has(id)) return false;
    ids.add(id);
  }
  return true;
}

export type BoardTicket = {
  id: string;
  workStatus: WorkStatus;
  canChangeStatus: boolean;
  title: string;
  assigneeEmployeeId: string | null;
  // 未割当の場合と、同じ会社の担当者が見つからない場合はnull。
  assigneeName: string | null;
  dueDate: string | null;

  // 削除されていない添付資料が1件以上あるか。
  hasAttachments: boolean;
};

// カードと詳細で共通の項目。
// 添付の有無はカードだけで使うため除外する。
export type TicketBase = Omit<BoardTicket, "hasAttachments">;

// 一覧には操作権限や履歴を含めず、選択時に詳細APIから取得する。
export type TicketSummary = Omit<TicketBase, "canChangeStatus">;

export { isIsoDateTime } from "@team-task-board/validation/iso-date-time";

// カード、完了済み一覧、アーカイブ一覧と詳細の共通項目。
export function isTicketSummary(value: unknown): value is TicketSummary {
  if (value === null || typeof value !== "object") return false;

  return (
    "id" in value && isUuid(value.id) &&
    "workStatus" in value && isWorkStatus(value.workStatus) &&
    "title" in value && typeof value.title === "string" &&
    "assigneeEmployeeId" in value && isUuidOrNull(value.assigneeEmployeeId) &&
    "assigneeName" in value && isStringOrNull(value.assigneeName) &&
    "dueDate" in value && isStoredDueDate(value.dueDate)
  );
}

export function isTicketBase(value: unknown): value is TicketBase {
  return isTicketSummary(value) &&
    "canChangeStatus" in value && typeof value.canChangeStatus === "boolean";
}

export function isNumberedTicket(value: unknown): value is TicketSummary & { ticketNo: number } {
  return isTicketSummary(value) && "ticketNo" in value && typeof value.ticketNo === "number" &&
    Number.isSafeInteger(value.ticketNo) && value.ticketNo > 0;
}

export function isWorkStatus(value: unknown): value is WorkStatus {
  return WORK_STATUSES.some((status) => status === value);
}

export function isUuidOrNull(value: unknown): value is string | null {
  return value === null || isUuid(value);
}

export function isStringOrNull(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}
