import { isUuid } from "@team-task-board/validation";
import { isBoardSortOrder, type BoardSortOrder } from "./board-sort";
import { readTeam, type TeamSummary } from "./teams";
import {
  WORK_STATUSES, isAssigneeOption, isTicketBase,
  type AssigneeOption, type BoardTicket, type TicketPermissions, type WorkStatus,
} from "./ticket-base";

// フロントとAPIの公開窓口。各モジュールはこのファイルを経由せずに依存先を読む。
export {
  WORK_STATUSES, WORK_STATUS_LABELS, isWorkStatus, isAssigneeOption,
  type WorkStatus, type BoardTicket, type TicketPermissions, type AssigneeOption,
} from "./ticket-base";
export * from "./board-sort";
export * from "./ticket-lists";
export * from "./ticket-detail";
export { contentBytes, MAX_CONTENT_BYTES, CONTENT_LIMIT_ERROR, checkTicketContent, isTicketEdit, EDIT_FIELDS, type EditField, type TicketContent, type TicketEdit } from "./ticket-content";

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
  sortOrder: BoardSortOrder;

  // チーム情報、ログイン中の社員の起票権限、担当者候補。
  team: BoardTeam;

  // 未着手・作業中・完了の各列。
  columns: BoardColumn[];
};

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
    !("sortOrder" in body) || !isBoardSortOrder(body.sortOrder) ||
    !("columns" in body) ||
    !Array.isArray(body.columns) ||
    !body.columns.every(isBoardColumn) ||
    body.columns.length !== WORK_STATUSES.length ||
    new Set(body.columns.map((column) => column.workStatus)).size !== WORK_STATUSES.length
  ) {
    throw new Error("ボードの応答形式が正しくありません");
  }

  // 確認が完了したチーム情報とボードの各列を返す。
  // 同じ列に重複した場合も、複数の列に現れた場合も拒否する。
  const ids = new Set<string>();
  for (const column of body.columns) {
    for (const ticket of column.tickets) {
      const id = ticket.id.toLowerCase();
      if (ids.has(id)) throw new Error("ボードに重複したチケットがあります");
      ids.add(id);
    }
  }

  return {
    team,
    sortOrder: body.sortOrder,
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
