import type { NextRequest, NextResponse } from "next/server";
import { isUuid } from "@team-task-board/validation";
import { withTeamAccess } from "../../../../../../../../teams/with-team-access";
import { getRequestAttachment } from "../../../../../../../../requests/read-requests";
import { attachmentResponse } from "../../../../../../../../tickets/attachment-response";

type Params = { teamId: string; ticketId: string; attachmentId: string };

export function GET(request: NextRequest, { params }: { params: Promise<Params> }) {
  return withTeamAccess<NextResponse>(request, params, "申請の添付資料", async (employee, team) => {
    const { ticketId, attachmentId } = await params;
    if (!isUuid(ticketId) || !isUuid(attachmentId)) return null;
    const file = await getRequestAttachment(employee, team.teamId, ticketId, attachmentId);
    return file ? attachmentResponse(file) : null;
  }, "添付資料が見つかりません。");
}
