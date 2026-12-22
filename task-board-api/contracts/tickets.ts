import { isUuid } from "@team-task-board/validation";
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
  // ログイン中の社員の起票権限。
  ticketPermissions: TicketPermissions;

  // 新規起票で選べる担当者の一覧。
  assigneeOptions: AssigneeOption[];
};

// チーム情報に含まれる起票権限と担当者候補を確認する。
function isBoardTeam(team: TeamSummary): team is BoardTeam {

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

function isBoardTicket(value: unknown, status: WorkStatus): value is BoardTicket {
  return (
    value !== null && typeof value === "object" &&
    "id" in value && isUuid(value.id) &&
    "workStatus" in value && value.workStatus === status &&
    "title" in value && typeof value.title === "string" &&
    "assigneeEmployeeId" in value && (value.assigneeEmployeeId === null || isUuid(value.assigneeEmployeeId)) &&
    "assigneeName" in value && (value.assigneeName === null || typeof value.assigneeName === "string") &&
    // 添付の有無がtrueまたはfalseで返っているか確認する。
    "hasAttachments" in value && typeof value.hasAttachments === "boolean" &&
    "dueDate" in value && (value.dueDate === null || typeof value.dueDate === "string")
  );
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

  // 起票権限と担当者候補のデータ形式を確認する。
  if (!isBoardTeam(team)) {
    throw new Error("起票権限または担当者候補の応答形式が正しくありません");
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
