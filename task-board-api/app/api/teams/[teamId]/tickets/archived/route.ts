import type { NextRequest } from "next/server";
import type { ArchivedTicketsResponse } from "@team-task-board/board-contracts/tickets";
import { withTeamAccess } from "../../../../../../teams/with-team-access";
import { listArchivedTickets } from "../../../../../../tickets/list-archived-tickets";

export function GET(
  request: NextRequest,
  { params }: { params: Promise<{ teamId: string }> },
) {
  return withTeamAccess<ArchivedTicketsResponse>(
    request,
    params,
    "アーカイブ一覧",
    async (employee, team) => ({
      team: { ...team, viewerEmployeeId: employee.employeeId },
      tickets: await listArchivedTickets(employee, team.teamId),
    }),
  );
}
