import { and, asc, eq, isNull } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { getDb } from "@team-task-board/db-client";

import type { EmployeeIdentity } from "@team-task-board/contracts/auth";

import type {
  AssigneeOption,
  TicketPermissions,
} from "@team-task-board/board-contracts/tickets";

import { employees } from "../../platform-api/db/schema/accounts";
import { teamMemberships } from "../db/schema/teams";
import { activeMembershipCondition } from "./active-membership";

// 新規起票で選べる担当者の一覧を取得する。
export async function listAssigneeOptions(
  employee: EmployeeIdentity,
  teamId: string,
  permissions: TicketPermissions,
): Promise<AssigneeOption[]> {

  // 直接起票と割り振りの両方ができる人だけ
  // 担当者候補を取得する。
  if (permissions.mode !== "direct" || !permissions.canAssign) {
    return [];
  }

  return listActiveAssignees(employee, teamId);
}

// 起票と担当変更の候補、保存時の対象者確認で同じ所属条件を使う。
export function listActiveAssignees(
  employee: EmployeeIdentity,
  teamId: string,
  db: Pick<ReturnType<typeof getDb>, "select"> = getDb(),
  targetId?: string,
) {
  // 同じ所属テーブルを、本人用と候補者用に分けて使う。
  const candidate = alias(teamMemberships, "candidate");

  return db

    // 担当者の内部IDと氏名を取得する。
    .select({
      employeeId: employees.id,
      fullName: employees.fullName,
    })

    // チーム所属テーブルを検索する。
    .from(teamMemberships)

    // 本人と同じ会社・同じチームに
    // 現在所属している人を探す。
    .innerJoin(
      candidate,
      and(
        eq(candidate.companyId, teamMemberships.companyId),
        eq(candidate.teamId, teamMemberships.teamId),
        isNull(candidate.leftAt),
        targetId ? eq(candidate.employeeId, targetId) : undefined,
      ),
    )

    // 候補者の氏名を社員マスタから取得する。
    .innerJoin(
      employees,
      and(
        eq(employees.companyId, candidate.companyId),
        eq(employees.id, candidate.employeeId),
      ),
    )

    // ログイン本人も対象チームに
    // 現在所属していることを確認する。
    .where(
      and(
        activeMembershipCondition(employee),
        eq(teamMemberships.teamId, teamId),
      ),
    )

    // 氏名順に並べる。同姓同名の場合はID順にする。
    .orderBy(asc(employees.fullName), asc(employees.id));
}