import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import { getDb } from "@team-task-board/db-client";
import { and, eq } from "drizzle-orm";
import { teamMemberships, teams } from "../db/schema/teams";
import { hasMemberGrant } from "./has-member-grant";
import { activeMembershipCondition } from "./active-membership";
// ボードAPIと画面で同じ起票権限の型を使う。
import type { TicketPermissions } from "@team-task-board/board-contracts/tickets";

type Reader = Pick<ReturnType<typeof getDb>, "select">;

// 起票・担当変更・編集で、同じ所属条件・個別権限を使う。
async function getMemberRules(
  employee: EmployeeIdentity,
  teamId: string,

  // 通常のDB接続、または保存中のトランザクションを使用する。
  db: Reader,
) {

  // チームの所属情報と操作権限を取得する。
  const [member] = await db
    .select({
      // チーム内での役割。
      role: teamMemberships.role,

      // チームの起票ルール。
      creationMode: teams.creationMode,

      // 直接起票の個別権限。
      direct: hasMemberGrant(employee, teamId, "create_direct"),

      // 担当者を割り振る個別権限。
      assign: hasMemberGrant(employee, teamId, "assign"),
      editScope: teams.editScope,
      edit: hasMemberGrant(employee, teamId, "edit"),
      deleteAttachment: hasMemberGrant(employee, teamId, "delete_attachment"),
      archive: hasMemberGrant(employee, teamId, "archive"),
      selfAssignEnabled: teams.selfAssignEnabled,
      reassignScope: teams.reassignScope,
      reassign: hasMemberGrant(employee, teamId, "reassign"),
      unassign: hasMemberGrant(employee, teamId, "unassign"),
    })

    // チーム所属テーブルを検索する。
    .from(teamMemberships)

    // チームテーブルを結合する。
    .innerJoin(
      teams,
      and(
        eq(teamMemberships.companyId, teams.companyId),
        eq(teamMemberships.teamId, teams.id),
      ),
    )

    // 同じ会社・ログイン本人・脱退していない・対象チーム。
    .where(
      and(
        activeMembershipCondition(employee),
        eq(teams.id, teamId),
      ),
    )

    // 該当するデータを1件取得する。
    .limit(1);

  return member;
}

// ログイン中の社員の起票権限を取得する。
export async function getTicketPermissions(
  employee: EmployeeIdentity,
  teamId: string,
  db: Reader = getDb(),
): Promise<TicketPermissions | null> {
  const member = await getMemberRules(employee, teamId, db);

  if (!member) {
    return null;
  }

  // チームリーダーかどうかを判定する。
  const leader = member.role === "leader";

  // 以下のいずれかに該当すれば直接起票できる。
  // ・チームリーダー
  // ・直接起票の個別権限を持っている
  // ・全メンバーが直接起票できる設定
  if (
    leader ||
    member.direct ||
    member.creationMode === "all_direct"
  ) {
    return {
      mode: "direct",
      canAssign: leader || member.assign,
    };
  }

  // 承認が必要なチームの場合は起票申請する。
  if (member.creationMode === "approval_required") {
    return {
      mode: "request",
      canAssign: false,
    };
  }

  // どの条件にも該当しなければ起票不可。
  return {
    mode: "forbidden",
    canAssign: false,
  };
}

// 既存チケットの編集と担当変更は、起票権限とは別々に判断する。
export async function getTicketActionPermissions(
  employee: EmployeeIdentity,
  teamId: string,
  ticket: { assigneeEmployeeId: string | null; archivedAt: Date | null },
  db: Reader = getDb(),
) {
  const member = await getMemberRules(employee, teamId, db);
  if (!member) return null;

  const leader = member.role === "leader";
  const unassigned = !ticket.archivedAt && ticket.assigneeEmployeeId === null;
  const assigned = !ticket.archivedAt && ticket.assigneeEmployeeId !== null;

  // 編集と引き継ぎはそれぞれ独立した3段階の設定を持つ。
  function allowed(scope: typeof teams.$inferSelect.editScope, granted: boolean) {
    return leader || scope === "all_members" || (scope === "selected_members" && granted);
  }

  const canEdit = !ticket.archivedAt && allowed(member.editScope, member.edit);
  return {
    canEdit,
    // アーカイブ中も同じ権限で解除できる。
    canArchive: leader || member.archive,
    // 添付当時の権限ではなく、現在の編集権限と添付者の社員IDで判定する。
    canDeleteAttachment: (uploaderId: string) => !ticket.archivedAt && (
      leader || member.deleteAttachment || (canEdit && uploaderId === employee.employeeId)
    ),
    assignment: {
      canClaim: unassigned && member.selfAssignEnabled,
      canAssign: unassigned && (leader || member.assign),
      canReassign: assigned && allowed(member.reassignScope, member.reassign),
      canUnassign: assigned && (leader || member.unassign),
    },
  };
}
