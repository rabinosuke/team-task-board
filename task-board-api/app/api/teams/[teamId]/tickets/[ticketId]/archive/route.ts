import { NextResponse, type NextRequest } from "next/server";
import { isArchiveChange } from "@team-task-board/board-contracts/tickets";
import { changeTicketArchive } from "../../../../../../../tickets/change-ticket-archive";
import { withTicketChange } from "../../../../../../../tickets/with-ticket-change";

export function PATCH(
  request: NextRequest,
  { params }: { params: Promise<{ teamId: string; ticketId: string }> },
) {
  return withTicketChange(request, params, async (employee, teamId, ticketId, body) => {
    if (!isArchiveChange(body)) {
      return NextResponse.json({ message: "アーカイブ操作の指定が正しくありません。" }, { status: 400 });
    }
    const result = await changeTicketArchive(employee, teamId, ticketId, body);
    if (result === "forbidden") {
      return NextResponse.json({ message: "アーカイブ・解除の権限がありません。" }, { status: 403 });
    }
    return result;
  });
}
