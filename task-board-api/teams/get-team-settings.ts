import { and, asc, eq, isNull } from "drizzle-orm";
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import { getDb } from "@team-task-board/db-client";
import { isPermission, type SettingsMember, type TeamSettings } from "@team-task-board/board-contracts/settings";
import { readSnapshot } from "../db/read-snapshot";
import { teams, teamMemberships } from "../db/schema/teams";
import { teamMemberPermissions } from "../db/schema/ticket-creation";
import { activeMembershipCondition } from "./active-membership";
import { memberNames } from "./member-names";

type Reader = Pick<ReturnType<typeof getDb>, "select">;

// 所属と権限を同じ時点で取得。更新処理からはチーム行を確保した後に呼ぶ。
export async function readTeamSettings(
  db: Reader, employee: EmployeeIdentity, teamId: string,
): Promise<TeamSettings | "forbidden" | null> {
  const [row] = await db.select({
    name: teams.name, role: teamMemberships.role, version: teams.settingsVersion,
    rules: {
      creationMode: teams.creationMode, selfAssignEnabled: teams.selfAssignEnabled,
      approvalScope: teams.approvalScope, editScope: teams.editScope, reassignScope: teams.reassignScope,
    },
  }).from(teams).innerJoin(teamMemberships, and(
    eq(teamMemberships.teamId, teams.id), activeMembershipCondition(employee),
  )).where(and(eq(teams.companyId, employee.companyId), eq(teams.id, teamId)));
  if (!row) return null;
  if (row.role !== "leader") return "forbidden";

  const names = memberNames(employee.companyId, teamId);
  const grants = teamMemberPermissions;
  const rows = await db.select({
    employeeId: names.id, name: names.fullName, role: names.role, code: grants.permissionCode,
    membershipVersion: names.membershipVersion,
  }).from(names).leftJoin(grants, and(eq(grants.teamId, teamId), eq(grants.employeeId, names.id)))
    .where(isNull(names.leftAt)).orderBy(asc(names.sortName), asc(names.id), asc(grants.permissionCode));
  const members = new Map<string, SettingsMember>();
  for (const { employeeId, name, role, code, membershipVersion } of rows) {
    const member: SettingsMember = members.get(employeeId) ?? { employeeId, name, role, membershipVersion, permissions: [] };
    if (isPermission(code)) member.permissions.push(code);
    members.set(employeeId, member);
  }
  return {
    team: { teamId, viewerEmployeeId: employee.employeeId, name: row.name, role: row.role }, version: row.version,
    rules: row.rules, members: [...members.values()],
  };
}

export function getTeamSettings(employee: EmployeeIdentity, teamId: string) {
  return getDb().transaction(tx => readTeamSettings(tx, employee, teamId), readSnapshot);
}
