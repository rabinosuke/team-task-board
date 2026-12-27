import type { NextRequest } from "next/server";
import type { RequestsResponse } from "@team-task-board/board-contracts/requests";
import { withTeamAccess } from "../../../../../teams/with-team-access";
import { listRequests } from "../../../../../requests/read-requests";

export function GET(request: NextRequest, { params }: { params: Promise<{ teamId: string }> }) {
  return withTeamAccess<RequestsResponse>(request, params, "起票申請一覧", async (employee, team) => {
    const result = await listRequests(employee, team.teamId);
    return result && { team: { ...team, viewerEmployeeId: employee.employeeId }, ...result };
  });
}
