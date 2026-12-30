import type { NextRequest } from "next/server";
import type { RequestsResponse } from "@team-task-board/board-contracts/requests";
import { withTeamSnapshot } from "../../../../../teams/with-team-access";
import { listRequests } from "../../../../../requests/read-requests";

export function GET(request: NextRequest, { params }: { params: Promise<{ teamId: string }> }) {
  return withTeamSnapshot<RequestsResponse>(request, params, "起票申請一覧", async (employee, team, db) => {
    const result = await listRequests(employee, team.teamId, db);
    return result && { team: { ...team, viewerEmployeeId: employee.employeeId }, ...result };
  });
}
