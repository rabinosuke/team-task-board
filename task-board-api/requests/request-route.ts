import { changeResponse } from "../teams/change-response";
import { NextResponse, type NextRequest } from "next/server";
import { isUuid } from "@team-task-board/validation";
import { isDecision, isVersion } from "@team-task-board/board-contracts/requests";
import { ATTACHMENT_COUNT_ERROR } from "@team-task-board/board-contracts/attachments";
import { withTeamAccess } from "../teams/with-team-access";
import { validateTicket } from "../tickets/validate-ticket";
import { changeRequest, type Resubmission } from "./change-request";
import { getRequestDetail, revisionAccess } from "./read-requests";

export type RequestContext = { params: Promise<{ teamId: string; ticketId: string }> };

function error(message: string, status = 400) {
  return NextResponse.json({ message }, { status });
}

async function readRevision(request: NextRequest): Promise<Resubmission | NextResponse> {
  const form = await request.formData().catch(() => null);
  const version = form?.get("version");
  if (!form || !isVersion(version) || form.getAll("version").length !== 1 ||
    ["title", "description", "dueDate"].some(key => form.getAll(key).length !== 1) ||
    [...form.keys()].some(key => !["version", "title", "description", "dueDate", "remove", "attachments", "fileNameEncoding"].includes(key))) {
    return error("再提出する項目を確認してください。");
  }
  const remove = form.getAll("remove");
  if (!remove.every(isUuid) || new Set(remove).size !== remove.length) return error("削除する添付資料を確認してください。");
  const result = await validateTicket(form, { mode: "request", canAssign: false });
  if (!result.ok) return error(result.message, result.status);
  return { action: "resubmit", version, input: result.value, remove };
}

// 詳細取得・判断・再提出で同じ本人確認と最新の申請詳細を使う。
export function requestRoute(request: NextRequest, { params }: RequestContext) {
  return withTeamAccess<NextResponse>(request, params, "起票申請", async (employee, team) => {
    const { ticketId } = await params;
    if (!isUuid(ticketId)) return null;
    const read = async () => {
      const detail = await getRequestDetail(employee, team.teamId, ticketId);
      return detail ? { request: detail } : null;
    };
    if (request.method === "GET") return changeResponse("read", read);
    const site = request.headers.get("sec-fetch-site");
    if (site && site !== "same-origin") return error("送信元を確認できません。", 403);
    if (request.method === "POST") {
      const access = await revisionAccess(employee, team.teamId, ticketId);
      if (access === "missing") return null;
      if (access === "forbidden") return error("この申請に対して操作できません。", 403);
      if (access === "conflict") return changeResponse("conflict", read);
    }
    const change = request.method === "POST" ? await readRevision(request) : await readDecision(request);
    if (change instanceof NextResponse) return change;
    const result = await changeRequest(employee, team.teamId, ticketId, change);
    if (result === "missing") return null;
    if (result === "forbidden") return error("この申請に対して操作できません。", 403);
    if (result === "invalid-assignee") return error("現在所属している担当者を選んでください。");
    if (result === "too-many") return error(ATTACHMENT_COUNT_ERROR);
    return changeResponse(result, read);
  }, "申請が見つかりません。");
}

async function readDecision(request: NextRequest) {
  const body: unknown = await request.json().catch(() => null);
  return isDecision(body) ? body : error("操作と入力内容を確認してください。");
}
