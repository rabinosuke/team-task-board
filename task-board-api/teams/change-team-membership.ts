import { and, eq, sql } from "drizzle-orm";
import { getDb } from "@team-task-board/db-client";
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import { isLastLeader, type MembershipChange } from "@team-task-board/board-contracts/members";
import { employees } from "../../platform-api/db/schema/accounts";
import { adminEvents } from "../../platform-api/db/schema/admin-events";
import { teamMemberships as memberships, teams } from "../db/schema/teams";
import { teamMemberPermissions as grants } from "../db/schema/ticket-creation";
import { tickets } from "../db/schema/tickets";
import { handoffCondition, readManagedTeam } from "./get-team-members";
import { lockTeamRules } from "./lock-team-rules";

export function changeTeamMembership(employee: EmployeeIdentity, teamId: string, input: MembershipChange) {
  return getDb().transaction(async tx => {
    const { companyId } = employee;
    const { employeeId, action } = input;
    if (employee.employeeId !== input.expectedViewerEmployeeId) return "forbidden";
    // 起票・承認・担当変更・設定保存と同じ順序でチームを確保し、待機後の状態で判断する。
    if (!await lockTeamRules(tx, companyId, teamId, "update")) return "missing";
    const current = await readManagedTeam(tx, employee, teamId);
    if (!current) return "missing";
    if (current === "forbidden") return "forbidden";
    if (input.version !== current.version) return "conflict";

    const target = current.members.find(member => member.employeeId === employeeId);
    const membership = and(eq(memberships.companyId, companyId), eq(memberships.teamId, teamId),
      eq(memberships.employeeId, employeeId));
    if ((action === "remove" || action === "demote") && target && isLastLeader(current.members, target)) {
      return "last-leader";
    }

    const now = sql`clock_timestamp()`;
    let event: Pick<typeof adminEvents.$inferInsert, "eventType" | "beforeValues" | "afterValues">;
    if (action === "promote" || action === "demote") {
      const role = action === "promote" ? "leader" : "member";
      if (!target || target.role === role) return "conflict";
      if (action === "promote" && !target.isActivated) return "inactive";
      // 在籍は続く。担当・加入日時・現在の個別指定はそのまま残す。
      await tx.update(memberships).set({ role }).where(membership);
      event = { eventType: "member_role_changed", beforeValues: { role: target.role }, afterValues: { role } };
    } else {
      const adding = action === "add";
      let returning = false;
      if (adding) {
        if (target) return "conflict";
        const [candidate] = await tx.select({ id: employees.id, leftAt: memberships.leftAt })
          .from(employees).leftJoin(memberships, membership)
          .where(and(eq(employees.companyId, companyId), eq(employees.id, employeeId)));
        if (!candidate) return "invalid";
        returning = candidate.leftAt !== null;
        if (returning) {
          await tx.update(memberships).set({ role: "member", leftAt: null, joinedAt: now }).where(membership);
        } else {
          // Drizzleの通常のinsertは既定値の日時列まで指定する。登録権限のある4列だけ渡す。
          await tx.execute(sql`insert into ${memberships} (company_id, team_id, employee_id, role)
            values (${companyId}, ${teamId}, ${employeeId}, 'member')`);
        }
      } else {
        if (!target) return "conflict";
        const [assigned] = await tx.select({ id: tickets.id }).from(tickets)
          .where(handoffCondition(teamId, employeeId)).limit(1);
        if (assigned) return "handoff";
        await tx.update(memberships).set({ leftAt: now }).where(membership);
      }
      // 既存データに残った脱退者の権限も再加入時に解除。別チームの権限には触れない。
      const cleared = await tx.delete(grants).where(and(eq(grants.teamId, teamId),
        eq(grants.employeeId, employeeId))).returning({ code: grants.permissionCode });
      event = {
        eventType: adding ? (returning ? "member_rejoined" : "member_added") : "member_removed",
        beforeValues: { active: !!target, role: target?.role ?? null, permissions: cleared.map(row => row.code).sort() },
        afterValues: { active: adding, role: adding ? "member" : null, permissions: [] },
      };
    }
    await tx.update(teams).set({ settingsVersion: current.version + 1 })
      .where(and(eq(teams.companyId, companyId), eq(teams.id, teamId)));
    await tx.insert(adminEvents).values({
      companyId, teamId, targetEmployeeId: employeeId, actorEmployeeId: employee.employeeId,
      occurredAt: now, ...event,
    });
    return "saved";
  });
}
