import { and, eq, sql } from "drizzle-orm";
import type { CurrentEmployee } from "@team-task-board/contracts/auth";
import type { GrantChange, TeamCreationGrants } from "@team-task-board/board-contracts/team-creation-grants";
import { getDb } from "@team-task-board/db-client";
import { employees } from "../../platform-api/db/schema/accounts";
import { adminEvents } from "../../platform-api/db/schema/admin-events";
import { teamCreationGrants as grants } from "../db/schema/teams";

export async function listTeamCreationGrants(viewer: CurrentEmployee): Promise<TeamCreationGrants | null> {
  if (!viewer.isCompanyAdmin) return null;
  const rows = await getDb().select({ employeeId: grants.employeeId }).from(grants)
    .where(eq(grants.companyId, viewer.companyId)).orderBy(grants.employeeId);
  return { viewerEmployeeId: viewer.employeeId, grantedEmployeeIds: rows.map(row => row.employeeId) };
}

export async function changeTeamCreationGrant(viewer: CurrentEmployee, change: GrantChange) {
  const { companyId, employeeId: actorEmployeeId } = viewer;
  if (!viewer.isCompanyAdmin || actorEmployeeId.toLowerCase() !== change.expectedViewerEmployeeId) return "forbidden";
  const { employeeId, action } = change;
  return getDb().transaction(async tx => {
    // 操作者の資格を先に確保し、照合後の管理者交代と保存が行き違わないようにする。
    const check = await tx.execute<{ allowed: boolean }>(
      sql`select public.lock_company_admin(${companyId}, ${actorEmployeeId}) as allowed`,
    );
    if (check.rows[0]?.allowed !== true) return "forbidden" as const;
    const [target] = await tx.select({ id: employees.id }).from(employees)
      .where(and(eq(employees.companyId, companyId), eq(employees.id, employeeId)));
    if (!target) return "missing" as const;

    // 付与は複合主キー、解除は削除した行で変更前の状態を検査する。競合時は履歴を増やさない。
    const granting = action === "grant";
    const [changed] = granting
      ? await tx.insert(grants).values({ companyId, employeeId }).onConflictDoNothing().returning()
      : await tx.delete(grants).where(and(eq(grants.companyId, companyId), eq(grants.employeeId, employeeId))).returning();
    if (!changed) return "conflict" as const;
    await tx.insert(adminEvents).values({
      companyId, actorEmployeeId, targetEmployeeId: employeeId,
      eventType: "team_creation_grant_changed", occurredAt: sql`clock_timestamp()`,
      beforeValues: { canCreateTeam: !granting }, afterValues: { canCreateTeam: granting },
    });
    return "saved" as const;
  });
}
