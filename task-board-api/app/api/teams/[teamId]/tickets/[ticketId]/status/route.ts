import { NextResponse, type NextRequest } from "next/server";
import { isStatusChange } from "@team-task-board/board-contracts/tickets";
import { changeTicketStatus } from "../../../../../../../tickets/change-ticket-status";
import { withTicketChange } from "../../../../../../../tickets/with-ticket-change";

// PATCH /api/teams/{teamId}/tickets/{ticketId}/status
export function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ teamId: string; ticketId: string }> },
) {
  return withTicketChange(request, params, async (employee, teamId, ticketId, body) => {
    if (!isStatusChange(body)) {
      return NextResponse.json({ message: "変更前後のステータスを確認してください。" }, { status: 400 });
    }
    const result = await changeTicketStatus(employee, teamId, ticketId, body);
    if (result === "forbidden") {
      return NextResponse.json({ message: "ステータスを変更する権限がありません。" }, { status: 403 });
    }
    return result;
  });
}
