import type { NextRequest } from "next/server";
import type { CompletedTicketsResponse } from "@team-task-board/board-contracts/tickets";
import { withTeamAccess } from "../../../../../../teams/with-team-access";
import { listCompletedTickets } from "../../../../../../tickets/list-completed-tickets";

export function GET(
  request: NextRequest,
  { params }: { params: Promise<{ teamId: string }> },
) {
  return withTeamAccess<CompletedTicketsResponse>(
    request,
    params,
    "完了済みチケット一覧",
    async (employee, team) => ({
      team: { ...team, viewerEmployeeId: employee.employeeId },
      tickets: await listCompletedTickets(employee, team.teamId),
    }),
  );
}
