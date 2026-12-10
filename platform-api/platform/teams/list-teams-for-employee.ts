import { and, asc, eq, isNull } from "drizzle-orm";
import { getDb } from "@team-task-board/db-client";
import { teamMemberships, teams } from "../../../task-board-api/db/schema/teams";

function selectActiveTeamsForEmployee(employeeId: string, teamId?: string) {
  // 所属チームを検索するタイミングで、DB操作に使うDrizzleを取得する。
  const db = getDb();
  return db
    .select({
      teamId: teams.id,
      name: teams.name,
      role: teamMemberships.role,
    })
    .from(teamMemberships)
    .innerJoin(
      teams,
      and(
        eq(teamMemberships.companyId, teams.companyId),
        eq(teamMemberships.teamId, teams.id),
      ),
    )
    .where(
      and(
        eq(teamMemberships.employeeId, employeeId),
        isNull(teamMemberships.leftAt),
        // チームIDを渡されたときだけ、そのチームに絞る。
        teamId === undefined ? undefined : eq(teams.id, teamId),
      ),
    );
}

// チーム一覧では、本人が現在所属するチームを名前順に返す。
export async function listTeamsForEmployee(employeeId: string) {
  return selectActiveTeamsForEmployee(employeeId).orderBy(
    asc(teams.name),
    asc(teams.id),
  );
}

// ボードを開くときは、指定のチームに本人が所属していれば1件返す。
export async function findTeamForEmployee(employeeId: string, teamId: string) {
  const [team] = await selectActiveTeamsForEmployee(employeeId, teamId).limit(1);
  return team ?? null;
}