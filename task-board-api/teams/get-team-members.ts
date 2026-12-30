import { and, asc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import { getDb } from "@team-task-board/db-client";
import type { HandoffTicket, TeamMembers } from "@team-task-board/board-contracts/members";
import { employeeActivation, employees } from "../../platform-api/db/schema/accounts";
import { readSnapshot } from "../db/read-snapshot";
import { teamMemberships as memberships } from "../db/schema/teams";
import { tickets } from "../db/schema/tickets";
import { readTeamSettings } from "./get-team-settings";
import { employeeDisplayName } from "./member-names";

// アーカイブ中も作業フェーズは残る。除外判定と引き継ぎ一覧で同じ条件を使う。
export function handoffCondition(teamId: string, employeeId?: string) {
  return and(eq(tickets.teamId, teamId), inArray(tickets.workStatus, ["todo", "in_progress"]),
    employeeId ? eq(tickets.assigneeEmployeeId, employeeId) : isNotNull(tickets.assigneeEmployeeId));
}

// 利用開始状態はメンバー管理でだけ必要。一覧と、チーム行を確保した後の保存で共用する。
export async function readManagedTeam(db: Pick<ReturnType<typeof getDb>, "select">, employee: EmployeeIdentity, teamId: string) {
  const settings = await readTeamSettings(db, employee, teamId);
  if (!settings || settings === "forbidden") return settings;
  const active = await db.select({ id: employeeActivation.employeeId }).from(employeeActivation)
    .innerJoin(memberships, and(eq(memberships.companyId, employeeActivation.companyId),
      eq(memberships.employeeId, employeeActivation.employeeId)))
    .where(and(eq(memberships.companyId, employee.companyId), eq(memberships.teamId, teamId),
      isNull(memberships.leftAt), eq(employeeActivation.isActivated, true)));
  const ids = new Set(active.map(row => row.id));
  return { ...settings, members: settings.members.map(m => ({ ...m, isActivated: ids.has(m.employeeId) })) };
}

export function getTeamMembers(employee: EmployeeIdentity, teamId: string) {
  return getDb().transaction(async (tx): Promise<TeamMembers | "forbidden" | null> => {
    const settings = await readManagedTeam(tx, employee, teamId);
    if (!settings || settings === "forbidden") return settings;

    const candidates = await tx.select({
      employeeId: employees.id, name: employeeDisplayName(),
      returning: sql<boolean>`${memberships.leftAt} is not null`,
    }).from(employees).leftJoin(memberships, and(
      eq(memberships.companyId, employees.companyId), eq(memberships.employeeId, employees.id),
      eq(memberships.teamId, teamId),
    )).where(and(eq(employees.companyId, employee.companyId),
      or(isNull(memberships.teamId), isNotNull(memberships.leftAt))))
      .orderBy(asc(employees.fullName), asc(employees.id));

    const rows = await tx.select({
      id: tickets.id, title: tickets.title, ticketNo: tickets.ticketNo, workStatus: tickets.workStatus,
      assigneeEmployeeId: tickets.assigneeEmployeeId, archived: sql<boolean>`${tickets.archivedAt} is not null`,
    }).from(tickets).innerJoin(memberships, and(eq(memberships.companyId, employee.companyId),
      eq(memberships.teamId, tickets.teamId), eq(memberships.employeeId, tickets.assigneeEmployeeId),
      isNull(memberships.leftAt))).where(handoffCondition(teamId)).orderBy(asc(tickets.ticketNo));
    const handoffs = rows.filter((row): row is HandoffTicket =>
      row.assigneeEmployeeId !== null && (row.workStatus === "todo" || row.workStatus === "in_progress"));
    return { ...settings, candidates, handoffs };
  }, readSnapshot);
}
