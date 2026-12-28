import { and, eq, inArray, sql } from "drizzle-orm";
import { getDb } from "@team-task-board/db-client";
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import { RULE_KEYS, type SettingsChange } from "@team-task-board/board-contracts/settings";
import { adminEvents } from "../../platform-api/db/schema/admin-events";
import { teams } from "../db/schema/teams";
import { teamMemberPermissions as grants } from "../db/schema/ticket-creation";
import { readTeamSettings } from "./get-team-settings";
import { lockTeamRules } from "./lock-team-rules";

export function saveTeamSettings(employee: EmployeeIdentity, teamId: string, input: SettingsChange) {
  return getDb().transaction(async tx => {
    // 表示時のIDは取り違えの検出専用。認可と履歴にはセッションの本人を使う。
    if (input.expectedViewerEmployeeId !== employee.employeeId) return "viewer-changed";
    if (!await lockTeamRules(tx, employee.companyId, teamId, "update")) return "missing";
    const current = await readTeamSettings(tx, employee, teamId);
    if (!current) return "missing";
    if (current === "forbidden") return "forbidden";
    if (current.version !== input.version) return "conflict";

    const members = new Map(current.members.map(member => [member.employeeId, member]));
    const changes = input.permissions.map(item => ({ ...item, employeeId: item.employeeId.toLowerCase() }));
    const index = changes.findIndex(item => members.get(item.employeeId)?.role !== "member");
    if (index !== -1) return { field: "permissions", index } as const;
    const changed = changes.filter(item =>
      members.get(item.employeeId)?.permissions.includes(item.code) !== item.granted);
    const fields = RULE_KEYS.filter(key => key in input.rules && input.rules[key] !== current.rules[key]);
    if (!changed.length && !fields.length) return "unchanged";

    const actor = { companyId: employee.companyId, teamId, actorEmployeeId: employee.employeeId };
    const events: (typeof adminEvents.$inferInsert)[] = [];
    if (fields.length) {
      events.push({
        ...actor, eventType: "team_rules_changed",
        beforeValues: Object.fromEntries(fields.map(key => [key, current.rules[key]])),
        afterValues: Object.fromEntries(fields.map(key => [key, input.rules[key]])),
      });
    }
    await tx.update(teams).set({
      ...input.rules, settingsVersion: current.version + 1,
    }).where(and(eq(teams.id, teamId), eq(teams.companyId, employee.companyId)));

    // 省略された組み合わせは保持。解除は社員と操作が両方一致する行だけに限定する。
    const add = changed.filter(item => item.granted);
    const remove = changed.filter(item => !item.granted);
    if (add.length) await tx.insert(grants).values(add.map(item => ({
      teamId, employeeId: item.employeeId, permissionCode: item.code,
    })));
    if (remove.length) {
      const pairs = remove.map(item => sql`(${item.employeeId}::uuid, ${item.code}::text)`);
      await tx.delete(grants).where(and(eq(grants.teamId, teamId),
        inArray(sql`(${grants.employeeId}, ${grants.permissionCode})`, pairs)));
    }
    for (const { employeeId, code, granted } of changed) {
      events.push({
        ...actor, targetEmployeeId: employeeId, eventType: granted ? "permission_granted" : "permission_revoked",
        beforeValues: { code, granted: !granted }, afterValues: { code, granted },
      });
    }
    await tx.insert(adminEvents).values(events);
    return "saved";
  });
}
