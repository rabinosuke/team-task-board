import { and, eq, sql } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";
import { employees } from "../../platform-api/db/schema/accounts";
import { teamMemberships } from "../db/schema/teams";

// 候補を絞る前にチーム内の同名を判定する。脱退者の申請・過去の担当にも同じ表示を使う。
// 一覧の各行で追加の問い合わせをせず、呼び出し元のSQLと同じ時点で読み取る。
export function memberNames(companyId: string, teamId: string, alias = "member_names") {
  const name = employees.fullName;
  const shortId = sql`left(${employees.id}::text, 8)`;
  const label = sql<string>`case
    when count(*) over (partition by ${name}) = 1 then ${name}
    else ${name} || '［' || case
      when count(*) over (partition by ${name}, ${shortId}) = 1 then ${shortId}
      else ${employees.id}::text end || '］' end`;
  return new QueryBuilder().select({
    id: employees.id, companyId: employees.companyId, fullName: label.as(`${alias}_display_name`),
    role: teamMemberships.role, sortName: employees.fullName, leftAt: teamMemberships.leftAt,
  }).from(teamMemberships)
    .innerJoin(employees, and(
      eq(employees.companyId, teamMemberships.companyId),
      eq(employees.id, teamMemberships.employeeId),
    ))
    .where(and(eq(teamMemberships.teamId, teamId), eq(teamMemberships.companyId, companyId)))
    .as(alias);
}
