import { and, eq, gt, isNull } from "drizzle-orm";
import { db } from "@/db";
import { employeeSessions } from "@/db/schema/sessions";
import { hashSessionToken } from "./session-token";

export async function findActiveEmployeeSession(token: string | undefined) {
  // Cookieがない場合や、発行したトークンの形式と合わない場合は無効。
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) {
    return null;
  }

  // 受け取ったトークンを、登録時と同じ方法でハッシュ化する。
  const tokenHash = hashSessionToken(token);

  const [session] = await db
    .select({ employeeId: employeeSessions.employeeId })
    .from(employeeSessions)
    .where(
      and(
        // ハッシュが一致し、有効期限内で、まだ失効していない行を探す。
        eq(employeeSessions.tokenHash, tokenHash),
        gt(employeeSessions.expiresAt, new Date()),
        isNull(employeeSessions.revokedAt),
      ),
    )
    .limit(1);

  // 有効なら社員の内部IDを含む結果を、見つからなければ null を返す。
  return session ?? null;
}