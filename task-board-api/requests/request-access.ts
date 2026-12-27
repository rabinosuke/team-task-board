import { allowsScope } from "../teams/permission-scope";
import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import type { getDb } from "@team-task-board/db-client";
import { teamMemberships, teams } from "../db/schema/teams";
import { tickets } from "../db/schema/tickets";
import { activeMembershipCondition } from "../teams/active-membership";
import { hasMemberGrant } from "../teams/has-member-grant";

type Reader = Pick<ReturnType<typeof getDb>, "select">;
export const applicant = alias(teamMemberships, "applicant");

// 閲覧中の社員は現役に限る。申請した人の所属は終了していても残す。
export async function requestAccess(db: Reader, employee: EmployeeIdentity, teamId: string) {
  const [member] = await db.select({
    role: teamMemberships.role,
    scope: teams.approvalScope,
    approve: hasMemberGrant(employee, teamId, "approve"),
    assign: hasMemberGrant(employee, teamId, "assign"),
  }).from(teamMemberships)
    .innerJoin(teams, and(eq(teams.id, teamMemberships.teamId), eq(teams.companyId, teamMemberships.companyId)))
    .where(and(activeMembershipCondition(employee), eq(teams.id, teamId)));
  if (!member) return null;
  const leader = member.role === "leader";
  const canReview = allowsScope(leader, member.scope, member.approve);
  const mine = eq(tickets.createdByEmployeeId, employee.employeeId);
  return {
    canReview, teamId, companyId: employee.companyId,
    canAssign: leader || member.assign,
    visible: and(eq(tickets.teamId, teamId), ne(tickets.approvalStatus, "not_required"), canReview ? undefined : mine),
    applicant: and(eq(applicant.teamId, teamId), eq(applicant.companyId, employee.companyId),
      eq(applicant.employeeId, tickets.createdByEmployeeId)),
    mine: sql<boolean>`${mine}`,
    applicantActive: sql<boolean>`${isNull(applicant.leftAt)}`,
  };
}

// 差し戻し→再提出で同じ状態に戻っても、古い画面から承認しない。DBのマイクロ秒まで照合する。
export const requestVersion = sql<string>`(extract(epoch from ${tickets.updatedAt}) * 1000000)::bigint::text`;
