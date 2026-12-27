import { and, eq, inArray, isNull } from "drizzle-orm";
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import { employees } from "../../platform-api/db/schema/accounts";
import { teamMemberships } from "../db/schema/teams";
import { ticketAttachments } from "../db/schema/ticket-creation";
import { tickets } from "../db/schema/tickets";
import { activeMembershipCondition } from "../teams/active-membership";

// チケットの一覧と詳細で、同じ項目名を使う。
export const ticketFields = {
  id: tickets.id,
  workStatus: tickets.workStatus,
  title: tickets.title,
  assigneeEmployeeId: tickets.assigneeEmployeeId,
  assigneeName: employees.fullName,
  dueDate: tickets.dueOn,
};

// クリップ・詳細一覧・ダウンロードで同じ添付を対象にする。
export const activeTicketAttachment = and(
  eq(ticketAttachments.ticketId, tickets.id),
  isNull(ticketAttachments.deletedAt),
);

// チームに公開されたチケットの検索条件を組み立てる。
// 完了後の日数やアーカイブによる絞り込みは、表示する画面ごとに決める。
export function ticketQueryConditions(employee: EmployeeIdentity, teamId: string) {
  return {
    // 検索する時点でも、同じ会社の本人がチームに所属していることを確認する。
    membership: and(
      eq(teamMemberships.teamId, tickets.teamId),
      activeMembershipCondition(employee),
    ),

    // 未割当のチケットも残すため、担当者の会社と社員IDはLEFT JOINの条件にする。
    assignee: and(
      eq(employees.companyId, teamMemberships.companyId),
      eq(employees.id, tickets.assigneeEmployeeId),
    ),

    // 承認前の申請は通常のチケットとして公開しない。
    visible: and(
      eq(tickets.teamId, teamId),
      inArray(tickets.approvalStatus, ["not_required", "approved"]),
    ),
  };
}
