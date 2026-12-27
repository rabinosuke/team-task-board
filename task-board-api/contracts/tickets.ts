import { isUuid } from "@team-task-board/validation";
import { isTicketAttachmentList, type TicketAttachment } from "./attachments";
import { readTeam, type TeamSummary } from "./teams";

// DBと通信に使う作業フェーズのコード。列の表示順はボードAPIが決める。
export const WORK_STATUSES = ["todo", "in_progress", "done"] as const;
export type WorkStatus = (typeof WORK_STATUSES)[number];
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
function isAssigneeOption(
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

// カードと詳細で共通の6項目。
// 添付の有無はカードだけで使うため除外する。
type TicketBase = Omit<BoardTicket, "hasAttachments">;

// 通常のチケット詳細に表示できる操作。申請履歴は含めない。
export type TicketEvent = {
  eventType: "created" | "approved";
  actorName: string | null;
  occurredAt: string;
};

export function isTicketEventType(value: unknown): value is TicketEvent["eventType"] {
  return value === "created" || value === "approved";
}

// 余分な項目（差し戻し理由や修正前の値など）を含む応答も拒否する。
function isTicketEvent(value: unknown): value is TicketEvent {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 3) return false;
  if (!("occurredAt" in value) || typeof value.occurredAt !== "string") return false;
  const timestamp = Date.parse(value.occurredAt);
  return (
    Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value.occurredAt &&
    "eventType" in value && isTicketEventType(value.eventType) &&
    "actorName" in value && isStringOrNull(value.actorName)
  );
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

  // 閲覧可能な変更履歴。該当する記録がなければ空配列。
  events: TicketEvent[];
};

// チケット詳細取得APIが返す応答全体の型。
export type TicketDetailResponse = {
  ticket: TicketDetail;
};

// カードと詳細で共通の6項目はすべて必須。未設定の担当者ID・担当者名・期限は null を許可する。
function isTicketBase(value: unknown): value is TicketBase {
  if (value === null || typeof value !== "object") return false;

  return (
    "id" in value && isUuid(value.id) &&
    "workStatus" in value && isWorkStatus(value.workStatus) &&
    "title" in value && typeof value.title === "string" &&
    "assigneeEmployeeId" in value && isUuidOrNull(value.assigneeEmployeeId) &&
    "assigneeName" in value && isStringOrNull(value.assigneeName) &&
    "dueDate" in value && isStringOrNull(value.dueDate)
  );
}

function isWorkStatus(value: unknown): value is WorkStatus {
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
    "events" in value && Array.isArray(value.events) && value.events.every(isTicketEvent) &&

    // アーカイブ日時がnullまたは文字列であることを確認する。
    "archivedAt" in value &&
    (
      value.archivedAt === null ||
      typeof value.archivedAt === "string"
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
