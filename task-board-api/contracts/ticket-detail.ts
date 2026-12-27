import { isTicketAttachmentList, type TicketAttachment } from "./attachments";
import { EDIT_FIELDS, type EditField } from "./ticket-content";
import {
  isIsoDateTime, isWorkStatus, isUuidOrNull, isStringOrNull, isTicketBase, isAssigneeOption,
  type AssigneeOption, type TicketBase, type WorkStatus,
} from "./ticket-base";

// 解除時は詳細を開いた時点のアーカイブ日時と照合する。
export type ArchiveChange =
  | { action: "archive"; expectedArchivedAt: null }
  | { action: "restore"; expectedArchivedAt: string };

export function isArchiveChange(value: unknown): value is ArchiveChange {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 2 ||
      !("action" in value) || !("expectedArchivedAt" in value)) return false;
  return (value.action === "archive" && value.expectedArchivedAt === null) ||
    (value.action === "restore" && isIsoDateTime(value.expectedArchivedAt));
}

// 画面を開いた時点の担当者も必須。null は未割当を表す。
export type AssignmentChange = {
  expectedAssigneeEmployeeId: string | null;
  assigneeEmployeeId: string | null;
};

export function isAssignmentChange(value: unknown): value is AssignmentChange {
  return !!value && typeof value === "object" && Object.keys(value).length === 2 &&
    "expectedAssigneeEmployeeId" in value && isUuidOrNull(value.expectedAssigneeEmployeeId) &&
    "assigneeEmployeeId" in value && isUuidOrNull(value.assigneeEmployeeId) &&
    value.expectedAssigneeEmployeeId !== value.assigneeEmployeeId;
}

// 表示中の列と担当者も照合し、古い画面から別の担当者の行を動かさない。
export type StatusChange = {
  expectedWorkStatus: WorkStatus;
  expectedAssigneeEmployeeId: string | null;
  workStatus: WorkStatus;
};

export function isStatusChange(value: unknown): value is StatusChange {
  return !!value && typeof value === "object" && Object.keys(value).length === 3 &&
    "expectedWorkStatus" in value && isWorkStatus(value.expectedWorkStatus) &&
    "expectedAssigneeEmployeeId" in value && isUuidOrNull(value.expectedAssigneeEmployeeId) &&
    "workStatus" in value && isWorkStatus(value.workStatus) &&
    value.expectedWorkStatus !== value.workStatus;
}

export type TicketAssignment = {
  canClaim: boolean;
  canAssign: boolean;
  canReassign: boolean;
  canUnassign: boolean;
  options: AssigneeOption[];
};

function isAssignment(value: unknown, current: string | null): value is TicketAssignment {
  if (!value || typeof value !== "object" ||
    !("canClaim" in value) || typeof value.canClaim !== "boolean" ||
    !("canAssign" in value) || typeof value.canAssign !== "boolean" ||
    !("canReassign" in value) || typeof value.canReassign !== "boolean" ||
    !("canUnassign" in value) || typeof value.canUnassign !== "boolean" ||
    !("options" in value) || !Array.isArray(value.options)) return false;
  if (current === null ? value.canReassign || value.canUnassign : value.canClaim || value.canAssign) {
    return false;
  }
  if (!value.canAssign && !value.canReassign && value.options.length) return false;
  const ids = new Set<string>();
  for (const option of value.options) {
    if (!isAssigneeOption(option) || option.employeeId === current || ids.has(option.employeeId)) return false;
    ids.add(option.employeeId);
  }
  return true;
}

export const ASSIGNMENT_EVENTS = ["claimed", "assigned", "reassigned", "unassigned"] as const;

// 公開用の履歴は操作ごとに項目を限定し、保存したJSON全体は渡さない。
export type TicketEvent = {
  actorName: string | null;
  occurredAt: string;
} & (
  | { eventType: "created" | "approved" | "attachment_added" | "attachment_deleted" | "archived" | "unarchived" }
  | { eventType: "edited"; fields: EditField[] }
  | { eventType: "status_changed"; beforeWorkStatus: WorkStatus; afterWorkStatus: WorkStatus }
  | {
      eventType: (typeof ASSIGNMENT_EVENTS)[number];
      beforeAssigneeName: string | null;
      afterAssigneeName: string | null;
    }
);

export function isTicketEventType(value: unknown): value is TicketEvent["eventType"] {
  return value === "created" || value === "approved" || value === "edited" ||
    value === "attachment_added" || value === "attachment_deleted" ||
    value === "archived" || value === "unarchived" ||
    value === "status_changed" || ASSIGNMENT_EVENTS.some((type) => type === value);
}

// 余分な項目（差し戻し理由や修正前の値など）を含む応答も拒否する。
function isTicketEvent(value: unknown): value is TicketEvent {
  if (!value || typeof value !== "object") return false;
  if (!("occurredAt" in value) || !isIsoDateTime(value.occurredAt) ||
    !("eventType" in value) || !isTicketEventType(value.eventType) ||
    !("actorName" in value) || !isStringOrNull(value.actorName)) return false;

  if (value.eventType === "created" || value.eventType === "approved" ||
      value.eventType === "archived" || value.eventType === "unarchived" ||
      value.eventType === "attachment_added" || value.eventType === "attachment_deleted") {
    return Object.keys(value).length === 3;
  }
  if (value.eventType === "status_changed") {
    return Object.keys(value).length === 5 &&
      "beforeWorkStatus" in value && isWorkStatus(value.beforeWorkStatus) &&
      "afterWorkStatus" in value && isWorkStatus(value.afterWorkStatus) &&
      value.beforeWorkStatus !== value.afterWorkStatus;
  }
  if (value.eventType === "edited") {
    return Object.keys(value).length === 4 && "fields" in value && Array.isArray(value.fields) &&
      value.fields.length > 0 && new Set(value.fields).size === value.fields.length &&
      value.fields.every((field) => EDIT_FIELDS.includes(field));
  }
  if (Object.keys(value).length !== 5 || !("beforeAssigneeName" in value) ||
      !("afterAssigneeName" in value)) return false;
  const fromUnassigned = value.eventType === "claimed" || value.eventType === "assigned";
  return (fromUnassigned ? value.beforeAssigneeName === null : typeof value.beforeAssigneeName === "string") &&
    (value.eventType === "unassigned" ? value.afterAssigneeName === null : typeof value.afterAssigneeName === "string");
}

// チケット詳細画面で使用するデータの型。
export type TicketDetail = TicketBase & {

  // チーム内のチケット番号。
  ticketNo: number;

  // チケットの説明。未入力の場合はnull。
  description: string | null;

  // アーカイブ日時。未アーカイブの場合はnull。
  archivedAt: string | null;

  // 削除されていない添付資料の一覧。
  attachments: TicketAttachment[];

  canEdit: boolean;
  canArchive: boolean;
  assignment: TicketAssignment;

  // 閲覧可能な変更履歴。該当する記録がなければ空配列。
  events: TicketEvent[];
};

// チケット詳細取得APIが返す応答全体の型。
export type TicketDetailResponse = {
  ticket: TicketDetail;
};

// チケット詳細情報を確認する。
function isTicketDetail(
  value: unknown,
): value is TicketDetail {
  return (
    // 共通項目を確認する。
    isTicketBase(value) &&

    // チケット番号が1以上の整数であることを確認する。
    "ticketNo" in value &&
    typeof value.ticketNo === "number" &&
    Number.isSafeInteger(value.ticketNo) &&
    value.ticketNo >= 1 &&

    // 説明がnullまたは文字列であることを確認する。
    "description" in value &&
    (
      value.description === null ||
      typeof value.description === "string"
    ) &&

    "attachments" in value && isTicketAttachmentList(value.attachments) &&
    "canEdit" in value && typeof value.canEdit === "boolean" &&
    "canArchive" in value && typeof value.canArchive === "boolean" &&
    "assignment" in value && isAssignment(value.assignment, value.assigneeEmployeeId) &&
    "events" in value && Array.isArray(value.events) && value.events.every(isTicketEvent) &&

    // アーカイブ中に解除以外の更新権限を含む応答は受け付けない。
    "archivedAt" in value &&
    (
      value.archivedAt === null ||
      (isIsoDateTime(value.archivedAt) && !value.canEdit && !value.canChangeStatus &&
        !value.assignment.canClaim && !value.assignment.canAssign &&
        !value.assignment.canReassign && !value.assignment.canUnassign &&
        !value.attachments.some((file) => file.canDelete))
    )
  );
}

// 詳細取得APIから受け取った応答を確認する。
export function readTicketDetail(
  body: unknown,
): TicketDetail {

  // 応答全体とチケット詳細のデータ形式を確認する。
  if (
    !body ||
    typeof body !== "object" ||
    !("ticket" in body) ||
    !isTicketDetail(body.ticket)
  ) {
    throw new Error(
      "チケット詳細の応答形式が正しくありません"
    );
  }

  // 確認が完了したチケット詳細を返す。
  return body.ticket;
}
