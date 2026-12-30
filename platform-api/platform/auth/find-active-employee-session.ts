import { and, eq, gt, isNull } from "drizzle-orm";
import { getDb } from "@team-task-board/db-client";
import { employees } from "@/db/schema/accounts"; // ① 社員マスタを読み込む
import { employeeSessions } from "@/db/schema/sessions";
import { hashSessionToken, isSessionToken } from "./session-token";

export async function findActiveEmployeeSession(
  token: string | undefined, reader?: Pick<ReturnType<typeof getDb>, "select">,
) {
  // Cookieにトークンがない場合や、発行時の形式と違う場合は無効。
  if (!isSessionToken(token)) {
    return null;
  }

  // DBに保存したハッシュと照合するため、受け取ったトークンをハッシュ化する。
  const tokenHash = hashSessionToken(token);

  // 社員を検索するタイミングで、DB操作に使うDrizzleを取得する。
  const db = reader ?? getDb();
  const [session] = await db
    // ② 検索結果として受け取る3項目を指定する。
    .select({
      employeeId: employeeSessions.employeeId,
      companyId: employees.companyId,
      isCompanyAdmin: employees.isCompanyAdmin,
    })
    .from(employeeSessions)
    // ③ セッションの社員IDと、社員マスタの内部IDが一致する行を結び付ける。
    .innerJoin(employees, eq(employeeSessions.employeeId, employees.id))
    .where(
      and(
        eq(employeeSessions.tokenHash, tokenHash), // トークンが一致する
        gt(employeeSessions.expiresAt, new Date()), // 有効期限内である
        isNull(employeeSessions.revokedAt), // まだ失効していない
      ),
    )
    .limit(1);

  // 有効なら社員情報を、該当するセッションがなければ null を返す。
  return session ?? null;
}
