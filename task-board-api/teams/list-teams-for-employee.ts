import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import type { TeamSummary } from "@team-task-board/board-contracts/teams";
import { and, asc, eq } from "drizzle-orm";
import { getDb } from "@team-task-board/db-client";
import { teamMemberships, teams } from "../db/schema/teams";
import { activeMembershipCondition } from "./active-membership";

type Reader = Pick<ReturnType<typeof getDb>, "select">;

// 一覧と詳細で共通して使う、現在の所属チームの検索。
function selectActiveTeamsForEmployee(db: Reader, employee: EmployeeIdentity, teamId?: string) {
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
        activeMembershipCondition(employee),

        // 詳細を開くときだけ、指定されたチームに絞る。
        teamId === undefined ? undefined : eq(teams.id, teamId),
      ),
    );
}

// 一覧画面用。同名チームの並び順も一定にする。
export async function listTeamsForEmployee(employee: EmployeeIdentity, db: Reader = getDb()): Promise<TeamSummary[]> {
  return selectActiveTeamsForEmployee(db, employee).orderBy(
    asc(teams.name),
    asc(teams.id),
  );
}

// ボード画面用。本人が所属していれば1件、該当しなければ null。
export async function findTeamForEmployee(
  employee: EmployeeIdentity,
  teamId: string,
  db: Reader = getDb(),
): Promise<TeamSummary | null> {
  const [team] = await selectActiveTeamsForEmployee(db, employee, teamId).limit(1);
  return team ?? null;
}
