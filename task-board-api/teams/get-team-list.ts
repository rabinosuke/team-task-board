import { getDb } from "@team-task-board/db-client";
import type { CurrentEmployee } from "@team-task-board/contracts/auth";
import type { TeamListResponse } from "@team-task-board/board-contracts/teams";
import { readSnapshot } from "../db/read-snapshot";
import { canCreateTeam } from "./can-create-team";
import { listTeamsForEmployee } from "./list-teams-for-employee";

// 作成直後も所属と作成権限を同じ時点で返す。所属がなくても権限は有効。
export function getTeamList(employee: CurrentEmployee): Promise<TeamListResponse> {
  return getDb().transaction(async tx => {
    const teams = await listTeamsForEmployee(employee, tx);
    const allowed = await canCreateTeam(employee, tx);
    return {
      viewerEmployeeId: employee.employeeId,
      teams,
      permissions: { isCompanyAdmin: employee.isCompanyAdmin, canCreateTeam: allowed },
    };
  }, readSnapshot);
}
