import { isUuid } from "@team-task-board/validation";
import { isTicketAttachmentList, type TicketAttachment } from "./attachments";
import { readTeam, type TeamSummary } from "./teams";
import { EDIT_FIELDS, isStoredDueDate, type EditField } from "./ticket-content";

export { checkTicketContent, isTicketEdit, EDIT_FIELDS, type EditField, type TicketContent, type TicketEdit } from "./ticket-content";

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

export type BoardColumn = {
  workStatus: WorkStatus;
  label: string;
  tickets: BoardTicket[];
};

// ボードで使用するチーム情報。
export type BoardTeam = TeamSummary & {
  // 現在ログインしている社員の内部ID。
  viewerEmployeeId: string;

  // ログイン中の社員の起票権限。
  ticketPermissions: TicketPermissions;

  // 新規起票で選べる担当者の一覧。
  assigneeOptions: AssigneeOption[];
};

// ログイン中の社員ID・起票権限・担当者候補を確認する。
function isBoardTeam(team: TeamSummary): team is BoardTeam {

  // ログイン中の社員IDが存在し、UUID形式か確認する。
  if (
    !("viewerEmployeeId" in team) ||
    !isUuid(team.viewerEmployeeId)
  ) {
    return false;
  }
  // 起票権限の項目が存在するか確認する。
  if (!("ticketPermissions" in team)) return false;

  // 起票権限を取り出す。
  const permissions = team.ticketPermissions;

  // 起票権限のデータ形式を確認する。
  if (
    !permissions ||
    typeof permissions !== "object" ||
    !("mode" in permissions) ||
    !("canAssign" in permissions) ||
    typeof permissions.canAssign !== "boolean"
  ) {
    return false;
  }

  // 担当者候補が配列で、全員の社員IDと氏名が正しい形式か確認する。
  if (
    !("assigneeOptions" in team) ||
    !Array.isArray(team.assigneeOptions) ||
    !team.assigneeOptions.every(isAssigneeOption)
  ) {
    return false;
  }

  // 割り振り権限がない場合は空の配列だけを許可する。
  if (!permissions.canAssign && team.assigneeOptions.length > 0) {
    return false;
  }

  // 直接起票の場合は、割り振り権限の有無を問わない。
  if (permissions.mode === "direct") return true;

  // 起票申請・起票不可の場合は担当者を指定できない。
  return (
    (permissions.mode === "request" ||
      permissions.mode === "forbidden") &&
    permissions.canAssign === false
  );
}
// ボードAPIから受け取るデータの型。
export type BoardResponse = {

  // チーム情報、ログイン中の社員の起票権限、担当者候補。
  team: BoardTeam;

  // 未着手・作業中・完了の各列。
  columns: BoardColumn[];
};

// カードと詳細で共通の項目。
// 添付の有無はカードだけで使うため除外する。
type TicketBase = Omit<BoardTicket, "hasAttachments">;

// 一覧には操作権限や履歴を含めず、選択時に詳細APIから取得する。
type TicketSummary = Omit<TicketBase, "canChangeStatus">;
export type CompletedTicket = TicketSummary & {
  workStatus: "done";
  ticketNo: number;
  completedAt: string;
  archivedAt: string | null;
};

export type ArchivedTicket = TicketSummary & {
  ticketNo: number;
  archivedAt: string;
};

type TicketListResponse<T> = {
  team: TeamSummary & { viewerEmployeeId: string };
  tickets: T[];
};

export type CompletedTicketsResponse = TicketListResponse<CompletedTicket>;
export type ArchivedTicketsResponse = TicketListResponse<ArchivedTicket>;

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

function isIsoDateTime(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value;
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

// カード、完了済み一覧、アーカイブ一覧と詳細の共通項目。
function isTicketSummary(value: unknown): value is TicketSummary {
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

function isTicketBase(value: unknown): value is TicketBase {
  return isTicketSummary(value) &&
    "canChangeStatus" in value && typeof value.canChangeStatus === "boolean";
}

function isNumberedTicket(value: unknown): value is TicketSummary & { ticketNo: number } {
  return isTicketSummary(value) && "ticketNo" in value && typeof value.ticketNo === "number" &&
    Number.isSafeInteger(value.ticketNo) && value.ticketNo > 0;
}

function isArchivedTicket(value: unknown): value is ArchivedTicket {
  return isNumberedTicket(value) && !("completedAt" in value) &&
    "archivedAt" in value && isIsoDateTime(value.archivedAt);
}

function isCompletedTicket(value: unknown): value is CompletedTicket {
  return isNumberedTicket(value) && value.workStatus === "done" &&
    "completedAt" in value && isIsoDateTime(value.completedAt) &&
    "archivedAt" in value && (value.archivedAt === null || isIsoDateTime(value.archivedAt));
}

function readTicketList<T extends TicketSummary>(
  body: unknown,
  isEntry: (value: unknown) => value is T,
): TicketListResponse<T> {
  const team = readTeam(body);
  if (
    !("viewerEmployeeId" in team) || !isUuid(team.viewerEmployeeId) ||
    !body || typeof body !== "object" || !("tickets" in body) ||
    !Array.isArray(body.tickets) || !body.tickets.every(isEntry) ||
    new Set(body.tickets.map((ticket) => ticket.id)).size !== body.tickets.length
  ) {
    throw new Error("チケット一覧の応答形式が正しくありません");
  }
  return { team: { ...team, viewerEmployeeId: team.viewerEmployeeId }, tickets: body.tickets };
}

export function readCompletedTickets(body: unknown): CompletedTicketsResponse {
  return readTicketList(body, isCompletedTicket);
}

export function readArchivedTickets(body: unknown): ArchivedTicketsResponse {
  return readTicketList(body, isArchivedTicket);
}

export function isWorkStatus(value: unknown): value is WorkStatus {
  return WORK_STATUSES.some((status) => status === value);
}

function isUuidOrNull(value: unknown): value is string | null {
  return value === null || isUuid(value);
}

function isStringOrNull(value: unknown): value is string | null {
  return value === null || typeof value === "string";
}

// ボードのカード情報を確認する。
function isBoardTicket(
  value: unknown,
  status: WorkStatus,
): value is BoardTicket {
  return (
    // 共通項目を確認する。
    isTicketBase(value) &&

    // カードの作業フェーズと表示する列が一致しているか確認する。
    value.workStatus === status &&

    // 添付資料の有無がtrueまたはfalseか確認する。
    "hasAttachments" in value &&
    typeof value.hasAttachments === "boolean"
  );
}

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

function isBoardColumn(value: unknown): value is BoardColumn {
  if (!value || typeof value !== "object" || !("workStatus" in value)) return false;
  const status = WORK_STATUSES.find((code) => code === value.workStatus);
  return (
    status !== undefined &&
    "label" in value && typeof value.label === "string" &&
    "tickets" in value && Array.isArray(value.tickets) &&
    value.tickets.every((ticket) => isBoardTicket(ticket, status))
  );
}

// ボードAPIから受け取ったデータの形式を確認する。
export function readBoard(body: unknown): BoardResponse {

  // チームID・チーム名・役割を確認する。
  const team = readTeam(body);

  // ログイン中の社員ID・起票権限・担当者候補の形式を確認する。
  if (!isBoardTeam(team)) {
    throw new Error(
      "ログイン中の社員ID・起票権限・担当者候補の応答形式が正しくありません",
    );
  }

  // ボードの列とチケットのデータ形式を確認する。
  if (
    !body ||
    typeof body !== "object" ||
    !("columns" in body) ||
    !Array.isArray(body.columns) ||
    !body.columns.every(isBoardColumn) ||
    body.columns.length !== WORK_STATUSES.length ||
    new Set(body.columns.map((column) => column.workStatus)).size !== WORK_STATUSES.length
  ) {
    throw new Error("ボードの応答形式が正しくありません");
  }

  // 確認が完了したチーム情報とボードの各列を返す。
  return {
    team,
    columns: body.columns,
  };
}

// 画面を開いた後も権限が変わり得るため、保存結果は201の応答で判断する。
export function readCreatedTicket(body: unknown) {
  if (!body || typeof body !== "object" || !("ticket" in body)) {
    throw new Error("起票結果がありません");
  }

  const ticket = body.ticket;
  if (
    !ticket || typeof ticket !== "object" ||
    !("id" in ticket) || !isUuid(ticket.id) ||
    !("ticketNo" in ticket) || typeof ticket.ticketNo !== "number" ||
    !Number.isSafeInteger(ticket.ticketNo) || ticket.ticketNo < 1 ||
    !("approvalStatus" in ticket) || !("workStatus" in ticket) ||
    !(
      (ticket.approvalStatus === "not_required" && ticket.workStatus === "todo") ||
      (ticket.approvalStatus === "pending" && ticket.workStatus === null)
    )
  ) {
    throw new Error("起票結果の形式が正しくありません");
  }

  return {
    id: ticket.id,
    ticketNo: ticket.ticketNo,
    approvalStatus: ticket.approvalStatus,
    workStatus: ticket.workStatus,
  };
}
