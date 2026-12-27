import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import { getDb } from "@team-task-board/db-client";
import { and, eq, sql } from "drizzle-orm";
import { teamMemberships, teams } from "../db/schema/teams";
import { activeMembershipCondition } from "./active-membership";
// ボードAPIと画面で同じ起票権限の型を使う。
import type { TicketPermissions } from "@team-task-board/board-contracts/tickets";

type Reader = Pick<ReturnType<typeof getDb>, "select">;

// 起票と既存チケットの担当変更で、同じ所属条件・個別権限を使う。
async function getMemberRules(
  employee: EmployeeIdentity,
  teamId: string,

  // 通常のDB接続、または保存中のトランザクションを使用する。
  db: Reader,
) {

  // 指定された個別権限を持っているか確認する。
  function hasGrant(code: string) {
    return sql<boolean>`exists (
      select 1 from team_member_permissions p
      where p.team_id = ${teams.id}
        and p.employee_id = ${teamMemberships.employeeId}
        and p.permission_code = ${code}
    )`;
  }

  // チームの所属情報と操作権限を取得する。
  const [member] = await db
    .select({
      // チーム内での役割。
      role: teamMemberships.role,

      // チームの起票ルール。
      creationMode: teams.creationMode,

      // 直接起票の個別権限。
      direct: hasGrant("create_direct"),

      // 担当者を割り振る個別権限。
      assign: hasGrant("assign"),
      selfAssignEnabled: teams.selfAssignEnabled,
      reassignScope: teams.reassignScope,
      reassign: hasGrant("reassign"),
      unassign: hasGrant("unassign"),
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

// 既存チケットの担当変更は、起票できないメンバーにも個別に許可できる。
export async function getAssignmentPermissions(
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

  return {
    canClaim: unassigned && member.selfAssignEnabled,
    canAssign: unassigned && (leader || member.assign),
    canReassign: assigned && (
      leader || member.reassignScope === "all_members" ||
      (member.reassignScope === "selected_members" && member.reassign)
    ),
    canUnassign: assigned && (leader || member.unassign),
  };
}
