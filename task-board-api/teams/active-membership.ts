import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import { and, eq, isNull } from "drizzle-orm";
import { teamMemberships } from "../db/schema/teams";

// チーム検索のWHEREと、チケット検索のJOINで使う所属条件。
// ここではSQLの条件を作るだけ。対象チームとの結合は呼び出し側で行う。
export function activeMembershipCondition(employee: EmployeeIdentity) {
  return and(
    eq(teamMemberships.companyId, employee.companyId),   // 同じ会社
    eq(teamMemberships.employeeId, employee.employeeId), // ログイン本人
    isNull(teamMemberships.leftAt),                     // 脱退していない
  );
}
