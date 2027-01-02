import { setAttachments } from "@team-task-board/board-contracts/attachments";
import {
  readCreatedTicket, readTicketDetail, type ArchiveChange, type AssignmentChange, type StatusChange,
  type TicketDetail, type TicketEdit, type WorkStatus,
} from "@team-task-board/board-contracts/tickets";

// ボードAPIから具体的な案内が返らない場合も、状況に合うメッセージを出す。
function errorMessage(status: number, body: unknown) {
  if (status === 401) return "ログインの有効期限が切れました。もう一度ログインしてください。";
  if (status === 413) return "送信サイズが上限を超えました。添付資料や入力内容を確認してください。";

  if (
    body && typeof body === "object" && "message" in body &&
    typeof body.message === "string" && body.message.trim() !== ""
  ) {
    return body.message;
  }

  switch (status) {
    case 400: return "入力内容を確認してください。";
    case 403: return "起票する権限がありません。";
    case 404: return "チームが見つかりません。";
    case 409: return "起票方法が変わりました。画面を更新してください。";
    case 503: return "現在サービスを利用できません。再送する前に起票結果を確認してください。";
    default: return "送信結果を確認できませんでした。再送する前に起票結果を確認してください。";
  }
}

// 送信結果の読み取りまでを担当し、パネルの開閉はフォーム側で行う。
export async function sendCreateTicketRequest(teamId: string, formData: FormData, operationId: string) {
  const response = await fetch(`/api/teams/${encodeURIComponent(teamId)}/tickets`, {
    method: "POST",
    headers: { "Idempotency-Key": operationId },
    signal: AbortSignal.timeout(60000),
    body: formData,
  });

  // NginxなどからJSON以外の応答が返ることもある。
  const body: unknown = await response.json().catch(() => null);
  if (response.status !== 201) {
    return {
      ok: false,
      status: response.status,
      message: errorMessage(response.status, body),
    } as const;
  }

  return { ok: true, replayed: response.headers.get("Idempotency-Replayed") === "true", ticket: readCreatedTicket(body) } as const;
}

export function ticketUrl(teamId: string, ticketId: string, source: "tickets" | "requests" = "tickets") {
  return `/api/teams/${encodeURIComponent(teamId)}/${source}/${encodeURIComponent(ticketId)}`;
}

// 取得・担当変更・編集で、添付と履歴を含む詳細と、選択したIDの一致を確認する。
function readSelectedTicket(body: unknown, ticketId: string) {
  const ticket = readTicketDetail(body);
  if (ticket.id !== ticketId) throw new Error("チケットIDが一致しません");
  return ticket;
}

// カードを押したときに、選んだチケットを1件取得する。
export async function fetchTicketDetail(
  teamId: string,
  ticketId: string,
  signal: AbortSignal,
) {
  const response = await fetch(ticketUrl(teamId, ticketId), {
    method: "GET",
    cache: "no-store",
    signal,
  });

  // エラー時の画面表示は呼び出し元で決める。
  if (response.status !== 200) {
    return { ok: false, status: response.status } as const;
  }

  return { ok: true, ticket: readSelectedTicket(await response.json(), ticketId) } as const;
}

// 保存時と競合時はどちらも、最新の詳細を受け取る。
export async function sendAssignmentChange(teamId: string, ticketId: string, change: AssignmentChange) {
  return patchTicket(`${ticketUrl(teamId, ticketId)}/assignee`, ticketId, change);
}

export async function sendTicketEdit(teamId: string, ticketId: string, edit: TicketEdit) {
  return patchTicket(ticketUrl(teamId, ticketId), ticketId, edit);
}

// ドラッグでも詳細でも、表示時の担当と列を一緒に送る。
export function sendStatusChange(
  teamId: string,
  ticket: Pick<TicketDetail, "id" | "workStatus" | "assigneeEmployeeId">,
  workStatus: WorkStatus,
) {
  const change: StatusChange = {
    expectedWorkStatus: ticket.workStatus,
    expectedAssigneeEmployeeId: ticket.assigneeEmployeeId,
    workStatus,
  };
  return patchTicket(`${ticketUrl(teamId, ticket.id)}/status`, ticket.id, change);
}

export function sendArchiveChange(teamId: string, ticketId: string, archivedAt: string | null) {
  const change: ArchiveChange = archivedAt === null
    ? { action: "archive", expectedArchivedAt: null }
    : { action: "restore", expectedArchivedAt: archivedAt };
  return patchTicket(`${ticketUrl(teamId, ticketId)}/archive`, ticketId, change);
}

async function patchTicket(
  url: string,
  ticketId: string,
  change: ArchiveChange | AssignmentChange | TicketEdit | StatusChange,
) {
  const response = await fetch(url, {
    method: "PATCH",
    // 応答が途切れても、パネルの操作を再開できるようにする。
    signal: AbortSignal.timeout(30000),
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(change),
  });
  if (response.status !== 200 && response.status !== 409) {
    return { status: response.status, ticket: null };
  }

  return { status: response.status, ticket: readSelectedTicket(await response.json(), ticketId) };
}

export type AttachmentAddition = { type: "add"; files: File[]; operationId: string };
export type AttachmentChange = AttachmentAddition | { type: "delete"; attachmentId: string };

export async function sendAttachmentChange(teamId: string, ticketId: string, change: AttachmentChange) {
  const url = `${ticketUrl(teamId, ticketId)}/attachments`;
  const signal = AbortSignal.timeout(60000);
  let response: Response;
  if (change.type === "add") {
    const body = new FormData();
    setAttachments(body, change.files);
    response = await fetch(url, {
      method: "POST", headers: { "Idempotency-Key": change.operationId }, body, signal,
    });
  } else {
    response = await fetch(`${url}/${encodeURIComponent(change.attachmentId)}`, { method: "DELETE", signal });
  }
  const body: unknown = await response.json().catch(() => null);
  if (response.status === 200 || (response.status === 409 && body && typeof body === "object" && "ticket" in body)) {
    return { status: response.status, replayed: response.headers.get("Idempotency-Replayed") === "true", ticket: readSelectedTicket(body, ticketId) };
  }
  const message = response.status === 400 || response.status === 413 || response.status === 409
    ? errorMessage(response.status, body) : null;
  return { status: response.status, ticket: null, message };
}

// ファイル本体は一覧を開いた時点では取得しない。
export async function fetchTicketAttachment(
  teamId: string,
  ticketId: string,
  attachmentId: string,
  signal: AbortSignal,
  source: "tickets" | "requests" = "tickets",
) {
  const url = `${ticketUrl(teamId, ticketId, source)}/attachments/${encodeURIComponent(attachmentId)}`;
  const response = await fetch(url, { cache: "no-store", signal });
  if (response.status !== 200) {
    return { ok: false, status: response.status } as const;
  }
  if (response.headers.get("Content-Type") !== "application/octet-stream") {
    throw new Error("添付資料の応答形式が正しくありません。");
  }
  return { ok: true, blob: await response.blob() } as const;
}
