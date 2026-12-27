import { changeResponse } from "../teams/change-response";
import { reusedOperation } from "./ticket-operation";
import { NextResponse, type NextRequest } from "next/server";
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import { isUuid } from "@team-task-board/validation";
import { withTeamAccess } from "../teams/with-team-access";
import { getTicketDetail } from "./get-ticket-detail";

type ChangeResult = "reused" | "saved" | "unchanged" | "missing" | "conflict" | NextResponse;

// 担当変更・本文編集・ステータス変更・添付操作・アーカイブで、認証・送信元・対象IDの検査と、最新の詳細の返し方をそろえる。
export function withTicketChange(
  request: NextRequest,
  params: Promise<{ teamId: string; ticketId: string }>,
  save: (employee: EmployeeIdentity, teamId: string, ticketId: string, body: unknown) => Promise<ChangeResult>,
) {
  return withTeamAccess<NextResponse>(request, params, "チケット情報", async (employee, team) => {
    const site = request.headers.get("sec-fetch-site");
    if (site && site !== "same-origin") {
      return NextResponse.json({ message: "送信元を確認できません。" }, { status: 403 });
    }
    const { ticketId } = await params;
    if (!isUuid(ticketId)) return null;

    // 添付追加は権限確認後にFormDataを読む。削除はURLだけを使う。
    const body: unknown = request.method === "PATCH" ? await request.json().catch(() => null) : null;
    const result = await save(employee, team.teamId, ticketId, body);
    if (result === "missing") return null;
    if (result === "reused") return NextResponse.json({ message: reusedOperation }, { status: 409 });
    if (result instanceof NextResponse) return result;

    // 競合時も最新の内容・操作権限・履歴を返し、自動で上書きしない。
    const response = await changeResponse(result === "unchanged" ? "saved" : result, async () => {
      const ticket = await getTicketDetail(employee, team.teamId, ticketId);
      return ticket ? { ticket } : null;
    });
    if (request.method === "POST" && result === "unchanged") {
      response?.headers.set("Idempotency-Replayed", "true");
    }
    return response;
  }, "チケットが見つかりません。");
}
