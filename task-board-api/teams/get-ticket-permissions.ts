import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import { getDb } from "@team-task-board/db-client";
import { and, eq, sql } from "drizzle-orm";
import { teamMemberships, teams } from "../db/schema/teams";
import { activeMembershipCondition } from "./active-membership";
// ボードAPIと画面で同じ起票権限の型を使う。
import type { TicketPermissions } from "@team-task-board/board-contracts/tickets";

// create-ticket.ts と validate-ticket.ts の
// 既存の読み込み先を維持する。
export type { TicketPermissions };

// ログイン中の社員の起票権限を取得する。
export async function getTicketPermissions(
  employee: EmployeeIdentity,
  teamId: string,

  // 通常のDB接続、または保存中のトランザクションを使用する。
  db: Pick<ReturnType<typeof getDb>, "select"> = getDb(),

): Promise<TicketPermissions | null> {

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

  // 所属情報が存在しなければ終了する。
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