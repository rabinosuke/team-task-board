import { NextResponse, type NextRequest } from "next/server";
import { isUuid } from "@team-task-board/validation";
import { isAssignmentChange } from "@team-task-board/board-contracts/tickets";
import { withTeamAccess } from "../../../../../../../teams/with-team-access";
import { changeTicketAssignee } from "../../../../../../../tickets/change-ticket-assignee";
import { getTicketDetail } from "../../../../../../../tickets/get-ticket-detail";

// PATCH /api/teams/{teamId}/tickets/{ticketId}/assignee
export function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ teamId: string; ticketId: string }> },
) {
  return withTeamAccess<NextResponse>(request, params, "担当者情報", async (employee, team) => {
    const site = request.headers.get("sec-fetch-site");
    if (site && site !== "same-origin") {
      return NextResponse.json({ message: "送信元を確認できません。" }, { status: 403 });
    }
    const { ticketId } = await params;
    if (!isUuid(ticketId)) return null;
    const change: unknown = await request.json().catch(() => null);
    if (!isAssignmentChange(change)) {
      return NextResponse.json({ message: "担当者の指定が正しくありません。" }, { status: 400 });
    }

    const result = await changeTicketAssignee(employee, team.teamId, ticketId, change);
    if (result === "missing") return null;
    if (result === "forbidden") {
      return NextResponse.json({ message: "担当者を変更する権限がありません。" }, { status: 403 });
    }
    if (result === "invalid") {
      return NextResponse.json({ message: "変更先の担当者を確認してください。" }, { status: 400 });
    }

    // 競合時も最新の担当者・操作権限・履歴を返し、自動で上書きしない。
    const ticket = await getTicketDetail(employee, team.teamId, ticketId);
    if (!ticket) return null;
    return NextResponse.json({ ticket }, { status: result === "conflict" ? 409 : 200 });
  }, "チケットが見つかりません。");
}
