import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import { DEFAULT_BOARD_SORT, type BoardSortChange } from "@team-task-board/board-contracts/tickets";
import { getDb } from "@team-task-board/db-client";
import { and, eq, sql } from "drizzle-orm";
import { boardPreferences } from "../db/schema/board-preferences";
import { teamMemberships } from "../db/schema/teams";
import { activeMembershipCondition } from "./active-membership";
import { lockTeamRules } from "./lock-team-rules";

type Reader = Pick<ReturnType<typeof getDb>, "select">;

// 所属確認と同じトランザクションで、表示する本人の設定だけを読む。
export async function getBoardSortOrder(db: Reader, teamId: string, employeeId: string) {
  const [row] = await db.select({ order: boardPreferences.sortOrder }).from(boardPreferences)
    .where(and(eq(boardPreferences.teamId, teamId), eq(boardPreferences.employeeId, employeeId)));
  return row?.order ?? DEFAULT_BOARD_SORT;
}

export async function saveBoardSortOrder(employee: EmployeeIdentity, teamId: string, input: BoardSortChange) {
  const { companyId, employeeId } = employee;
  if (employeeId.toLowerCase() !== input.expectedViewerEmployeeId.toLowerCase()) return "viewer-changed";

  return getDb().transaction(async tx => {
    if (!await lockTeamRules(tx, companyId, teamId)) return "missing";
    // 設定行がまだない初回も、同じ本人の保存同士だけを順番に処理する。
    const [member] = await tx.select({ id: teamMemberships.employeeId }).from(teamMemberships)
      .where(and(activeMembershipCondition(employee), eq(teamMemberships.teamId, teamId))).for("update");
    if (!member) return "missing";

    const current = await getBoardSortOrder(tx, teamId, employeeId);
    if (current === input.sortOrder) return "saved";
    if (current !== input.expectedSortOrder) return "conflict";

    const values = { sortOrder: input.sortOrder, updatedAt: sql`clock_timestamp()` };
    await tx.insert(boardPreferences).values({ teamId, employeeId, ...values })
      .onConflictDoUpdate({
        target: [boardPreferences.teamId, boardPreferences.employeeId],
        set: values,
      });
    return "saved";
  });
}
