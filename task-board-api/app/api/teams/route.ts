import type { TeamListResponse } from "@team-task-board/board-contracts/teams";
import { NextResponse, type NextRequest } from "next/server";
import { withEmployeeSession } from "../../../platform/with-employee-session";
import { canCreateTeam } from "../../../teams/can-create-team";
import { listTeamsForEmployee } from "../../../teams/list-teams-for-employee";

export function GET(request: NextRequest) {
  return withEmployeeSession(request, "チーム一覧", async (employee) => {
    // 所属の有無にかかわらず、セッションで確認した社員の権限を返す。
    const [teams, allowed] = await Promise.all([
      listTeamsForEmployee(employee),
      canCreateTeam(employee),
    ]);

    return NextResponse.json({
      viewerEmployeeId: employee.employeeId,
      teams,
      permissions: {
        isCompanyAdmin: employee.isCompanyAdmin,
        canCreateTeam: allowed,
      },
    } satisfies TeamListResponse);
  });
}
