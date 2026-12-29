import { and, eq, sql } from "drizzle-orm";
import { QueryBuilder } from "drizzle-orm/pg-core";
import { employees } from "../../platform-api/db/schema/accounts";
import { teamMemberships } from "../db/schema/teams";

// チーム内の表示と、会社の社員から選ぶ追加候補で同じ同名判定を使う。
export function employeeDisplayName() {
  const name = employees.fullName;
  const shortId = sql`left(${employees.id}::text, 8)`;
  return sql<string>`case
    when count(*) over (partition by ${name}) = 1 then ${name}
    else ${name} || '［' || case
      when count(*) over (partition by ${name}, ${shortId}) = 1 then ${shortId}
      else ${employees.id}::text end || '］' end`;
}

// 候補を絞る前にチーム内の同名を判定する。脱退者の申請・過去の担当にも同じ表示を使う。
export function memberNames(companyId: string, teamId: string, alias = "member_names") {
  return new QueryBuilder().select({
    id: employees.id, companyId: employees.companyId, fullName: employeeDisplayName().as(`${alias}_display_name`),
    membershipVersion: sql<string>`(extract(epoch from ${teamMemberships.joinedAt}) * 1000000)::bigint::text`.as(`${alias}_membership_version`),
    role: teamMemberships.role, sortName: employees.fullName, leftAt: teamMemberships.leftAt,
  }).from(teamMemberships)
    .innerJoin(employees, and(
      eq(employees.companyId, teamMemberships.companyId),
      eq(employees.id, teamMemberships.employeeId),
    ))
    .where(and(eq(teamMemberships.teamId, teamId), eq(teamMemberships.companyId, companyId)))
    .as(alias);
}
