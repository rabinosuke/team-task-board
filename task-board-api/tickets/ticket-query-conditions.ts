import { and, eq, inArray, isNull, sql } from "drizzle-orm";
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import { memberNames } from "../teams/member-names";
import { teamMemberships } from "../db/schema/teams";
import { ticketAttachments } from "../db/schema/ticket-creation";
import { tickets } from "../db/schema/tickets";
import { hasMemberGrant } from "../teams/has-member-grant";
import { activeMembershipCondition } from "../teams/active-membership";

// クリップ・詳細一覧・ダウンロードで同じ添付を対象にする。
export const activeTicketAttachment = and(
  eq(ticketAttachments.ticketId, tickets.id),
  isNull(ticketAttachments.deletedAt),
);

// チームに公開されたチケットの検索条件を組み立てる。
// 完了後の日数やアーカイブによる絞り込みは、表示する画面ごとに決める。
export function ticketQueryConditions(employee: EmployeeIdentity, teamId: string) {
  const assignees = memberNames(employee.companyId, teamId, "assignees");
  return {
    assignees,
    fields: {
      id: tickets.id, workStatus: tickets.workStatus, title: tickets.title,
      assigneeEmployeeId: tickets.assigneeEmployeeId,
      assigneeName: sql<string | null>`${assignees.fullName}`,
      dueDate: tickets.dueOn,
    },
    // 検索する時点でも、同じ会社の本人がチームに所属していることを確認する。
    membership: and(
      eq(teamMemberships.teamId, tickets.teamId),
      activeMembershipCondition(employee),
    ),

    // ボード、詳細、保存処理で同じ条件を使う。未割当の場合も必ず真偽値を返す。
    canChangeStatus: sql<boolean>`${tickets.archivedAt} is null and (
      ${teamMemberships.role} = 'leader'
      or ${tickets.assigneeEmployeeId} is not distinct from ${employee.employeeId}
      or ${hasMemberGrant(employee, teamId, "change_status")}
    )`,

    // 未割当のチケットも残すため、担当者の会社と社員IDはLEFT JOINの条件にする。
    assignee: and(
      eq(assignees.companyId, teamMemberships.companyId),
      eq(assignees.id, tickets.assigneeEmployeeId),
    ),

    // 承認前の申請は通常のチケットとして公開しない。
    visible: and(
      eq(tickets.teamId, teamId),
      inArray(tickets.approvalStatus, ["not_required", "approved"]),
    ),
  };
}
