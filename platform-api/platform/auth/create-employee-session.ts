import { and, eq } from "drizzle-orm";
import { employees } from "@/db/schema/accounts";
import { authenticateEmployee } from "./authenticate-employee";
import { employeeIsActive } from "./employee-activation";
import { getDb } from "@team-task-board/db-client";
import { employeeSessions } from "@/db/schema/sessions";
import { createSessionToken, hashSessionToken } from "./session-token";

// セッションの有効期間をミリ秒で指定する。暫定で8時間。
const EMPLOYEE_SESSION_DURATION_MS = 8 * 60 * 60 * 1000;

export async function createLoginSession(companyCode: string, employeeCode: string, password: string) {
  const verified = await authenticateEmployee(companyCode, employeeCode, password);
  if (!verified) return null;
  return getDb().transaction(async tx => {
    // 照合後に再設定が先に確定していれば旧パスワードでの発行を止める。
    // ログインが先なら再設定がこの登録を待ち、作成したセッションも失効させる。
    const [current] = await tx.select({ hash: employees.passwordHash }).from(employees)
      .where(and(eq(employees.id, verified.employeeId), employeeIsActive)).for("share");
    if (current?.hash !== verified.passwordHash) return null;
    return createEmployeeSession(verified.employeeId, tx);
  });
}

export async function createEmployeeSession(employeeId: string, db: Pick<ReturnType<typeof getDb>, "insert"> = getDb()) {
  // Cookieに入れるトークンを発行する。
  const token = createSessionToken();

  // DBに保存する照合用のハッシュを作る。
  const tokenHash = hashSessionToken(token);

  // 現在時刻に有効期間を足して、期限を決める。
  const expiresAt = new Date(Date.now() + EMPLOYEE_SESSION_DURATION_MS);

  // 社員セッションを1行登録し、DBへの保存が終わるまで待つ。
  await db.insert(employeeSessions).values({
    employeeId,
    tokenHash,
    expiresAt,
  });

  // ログインAPIがCookieを作るために、元のトークンと期限を返す。
  return { token, expiresAt };
}
