import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import { getDb } from "@team-task-board/db-client";
import { and, eq } from "drizzle-orm";
import { teamCreationGrants } from "../db/schema/teams";

// ログイン中の会社・社員に対する付与を確認する。管理者資格や所属件数は使わない。
export async function canCreateTeam(
  employee: EmployeeIdentity, db: Pick<ReturnType<typeof getDb>, "select"> = getDb(),
): Promise<boolean> {
  const [grant] = await db
    .select({ employeeId: teamCreationGrants.employeeId })
    .from(teamCreationGrants)
    .where(and(
      eq(teamCreationGrants.companyId, employee.companyId),
      eq(teamCreationGrants.employeeId, employee.employeeId),
    ))
    .limit(1);

  return grant !== undefined;
}
