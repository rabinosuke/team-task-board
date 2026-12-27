import { NextResponse, type NextRequest } from "next/server";
import { isAssignmentChange } from "@team-task-board/board-contracts/tickets";
import { changeTicketAssignee } from "../../../../../../../tickets/change-ticket-assignee";
import { withTicketChange } from "../../../../../../../tickets/with-ticket-change";

// PATCH /api/teams/{teamId}/tickets/{ticketId}/assignee
export function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ teamId: string; ticketId: string }> },
) {
  return withTicketChange(request, params, async (employee, teamId, ticketId, change) => {
    if (!isAssignmentChange(change)) {
      return NextResponse.json({ message: "担当者の指定が正しくありません。" }, { status: 400 });
    }

    const result = await changeTicketAssignee(employee, teamId, ticketId, change);
    if (result === "forbidden") {
      return NextResponse.json({ message: "担当者を変更する権限がありません。" }, { status: 403 });
    }
    if (result === "invalid") {
      return NextResponse.json({ message: "変更先の担当者を確認してください。" }, { status: 400 });
    }
    return result;
  });
}
