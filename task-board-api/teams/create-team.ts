import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@team-task-board/db-client";
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import type { TeamCreation } from "@team-task-board/board-contracts/teams";
import { adminEvents } from "../../platform-api/db/schema/admin-events";
import { teamCreationOps as ops, teams } from "../db/schema/teams";
import { insertMembership } from "./insert-membership";
import { findTeamForEmployee } from "./list-teams-for-employee";

type Result = { status: "forbidden" } | { status: "conflict" } | { status: "saved"; teamId: string; replayed: boolean };

export async function createTeam(viewer: EmployeeIdentity, input: TeamCreation): Promise<Result> {
  const { companyId, employeeId } = viewer;
  const { operationId, name } = input;
  if (employeeId.toLowerCase() !== input.expectedViewerEmployeeId) return { status: "forbidden" };

  return getDb().transaction(async tx => {
    // 同じ作成者の権限解除と作成を直列化し、待機が解けた後のSQLで先行操作を確認する。
    const grant = await tx.execute<{ allowed: boolean }>(
      sql`select public.lock_team_creation_grant(${companyId}, ${employeeId}) as allowed`,
    );
    if (!grant.rows[0]?.allowed) return { status: "forbidden" };

    const [prior] = await tx.select({ teamId: ops.teamId }).from(ops)
      .where(and(eq(ops.companyId, companyId), eq(ops.employeeId, employeeId), eq(ops.operationId, operationId)));
    if (prior) {
      const team = await findTeamForEmployee(viewer, prior.teamId, tx);
      if (!team || team.name !== name) return { status: "conflict" };
      return { status: "saved", teamId: team.teamId, replayed: true };
    }

    // 5つの初期ルール・設定の版・採番はDB定義にそろえる。
    const created = await tx.execute<{ id: string }>(sql`
      insert into ${teams} (company_id, name) values (${companyId}, ${name}) returning id`);
    const teamId = created.rows[0].id;
    await insertMembership(tx, companyId, teamId, employeeId, "leader");
    await tx.execute(sql`insert into ${ops} (company_id, employee_id, operation_id, team_id)
      values (${companyId}, ${employeeId}, ${operationId}, ${teamId})`);
    await tx.insert(adminEvents).values({
      companyId, teamId, actorEmployeeId: employeeId, targetEmployeeId: employeeId,
      eventType: "team_created", occurredAt: sql`clock_timestamp()`, afterValues: { name, role: "leader" },
    });
    return { status: "saved", teamId, replayed: false };
  });
}
