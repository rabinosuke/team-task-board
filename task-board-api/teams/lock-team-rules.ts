import { and, eq } from "drizzle-orm";
import type { getDb } from "@team-task-board/db-client";
import { teams } from "../db/schema/teams";

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

// 先にチーム、その次にチケット。通常の更新同士は共有でき、権限変更とは順番に実行する。
// 待機前の権限を使わないよう、所属・操作権限はこの後の別のSQLで再確認する。
export async function lockTeamRules(
  tx: Transaction, companyId: string, teamId: string, mode: "share" | "update" = "share",
) {
  const [team] = await tx.select({ id: teams.id }).from(teams)
    .where(and(eq(teams.companyId, companyId), eq(teams.id, teamId))).for(mode);
  return !!team;
}
