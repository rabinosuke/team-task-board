import { and, eq, isNull, sql } from "drizzle-orm";
import { inviteHours } from "@team-task-board/contracts/invitations";
import { resetMinutes, type PasswordPurpose } from "@team-task-board/contracts/password";
import type { getDb } from "@team-task-board/db-client";
import type { employees } from "@/db/schema/accounts";
import { employeeAuthTokens as tokens } from "@/db/schema/employee-auth-tokens";
import { createSessionToken, hashSessionToken } from "./session-token";

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

export function openLink(employeeId: string | typeof employees.id, purpose: PasswordPurpose) {
  return and(eq(tokens.employeeId, employeeId), eq(tokens.purpose, purpose), isNull(tokens.usedAt), isNull(tokens.revokedAt));
}

// 社員行を確保して発行可否を判定した後で呼ぶ。期限切れも含め同じ用途の旧リンクだけを閉じる。
export async function issuePasswordLink(tx: Transaction, employeeId: string, purpose: PasswordPurpose) {
  const minutes = purpose === "invite" ? inviteHours * 60 : resetMinutes;
  const secret = createSessionToken();
  await tx.update(tokens).set({ revokedAt: sql`clock_timestamp()` }).where(openLink(employeeId, purpose));
  // 列単位でINSERTを許可された項目だけを指定する。
  await tx.execute(sql`
    INSERT INTO ${tokens} (employee_id, purpose, token_hash, created_at, expires_at)
    VALUES (${employeeId}, ${purpose}, ${hashSessionToken(secret)}, statement_timestamp(),
      statement_timestamp() + ${minutes} * interval '1 minute')`);
  return secret;
}
