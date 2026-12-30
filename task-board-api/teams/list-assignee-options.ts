import { and, asc, eq, isNull } from "drizzle-orm";
import { getDb } from "@team-task-board/db-client";

import type { EmployeeIdentity } from "@team-task-board/contracts/auth";

import type {
  AssigneeOption,
  TicketPermissions,
} from "@team-task-board/board-contracts/tickets";

import { memberNames } from "./member-names";
import { teamMemberships } from "../db/schema/teams";
import { activeMembershipCondition } from "./active-membership";

// 新規起票で選べる担当者の一覧を取得する。
export async function listAssigneeOptions(
  employee: EmployeeIdentity,
  teamId: string,
  permissions: TicketPermissions,
  db: Pick<ReturnType<typeof getDb>, "select"> = getDb(),
): Promise<AssigneeOption[]> {

  // 直接起票と割り振りの両方ができる人だけ
  // 担当者候補を取得する。
  if (permissions.mode !== "direct" || !permissions.canAssign) {
    return [];
  }

  return listActiveAssignees(employee, teamId, db);
}

// 起票と担当変更の候補、保存時の対象者確認で同じ所属条件を使う。
export function listActiveAssignees(
  employee: EmployeeIdentity,
  teamId: string,
  db: Pick<ReturnType<typeof getDb>, "select"> = getDb(),
  targetId?: string,
) {
  const candidate = memberNames(employee.companyId, teamId);
  return db
    .select({ employeeId: candidate.id, fullName: candidate.fullName })
    .from(teamMemberships)
    .innerJoin(candidate, and(
      eq(candidate.companyId, teamMemberships.companyId),
      isNull(candidate.leftAt),
      targetId ? eq(candidate.id, targetId) : undefined,
    ))
    // ログイン本人も対象チームに
    // 現在所属していることを確認する。
    .where(
      and(
        activeMembershipCondition(employee),
        eq(teamMemberships.teamId, teamId),
      ),
    )

    // 氏名順に並べる。同姓同名の場合はID順にする。
    .orderBy(asc(candidate.sortName), asc(candidate.id));
}