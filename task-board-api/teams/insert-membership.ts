import { sql } from "drizzle-orm";
import type { getDb } from "@team-task-board/db-client";
import type { TeamRole } from "@team-task-board/board-contracts/teams";
import { teamMemberships } from "../db/schema/teams";

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

// 通常のinsertでは既定値の日時列も指定される。加入日時はDBに任せ、許可された列だけ渡す。
export async function insertMembership(tx: Transaction, companyId: string, teamId: string, employeeId: string, role: TeamRole) {
  await tx.execute(sql`insert into ${teamMemberships} (company_id, team_id, employee_id, role)
    values (${companyId}, ${teamId}, ${employeeId}, ${role})`);
}
