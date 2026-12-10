import { randomBytes } from "node:crypto";
import { getDb } from "@team-task-board/db-client";
import { employeeSessions } from "@/db/schema/sessions";
import { hashSessionToken } from "./session-token";

// セッションの有効期間をミリ秒で指定する。暫定で8時間。
const EMPLOYEE_SESSION_DURATION_MS = 8 * 60 * 60 * 1000;

export async function createEmployeeSession(employeeId: string) {
  // Node.js標準の機能で32バイトの乱数を作り、Cookieに入れられる文字列にする。
  const token = randomBytes(32).toString("base64url");

  // DBに保存する照合用のハッシュを作る。
  const tokenHash = hashSessionToken(token);

  // 現在時刻に有効期間を足して、期限を決める。
  const expiresAt = new Date(Date.now() + EMPLOYEE_SESSION_DURATION_MS);

  // セッションの登録に使うDrizzleを取得する。
  const db = getDb();
  // 社員セッションを1行登録し、DBへの保存が終わるまで待つ。
  await db.insert(employeeSessions).values({
    employeeId,
    tokenHash,
    expiresAt,
  });

  // ログインAPIがCookieを作るために、元のトークンと期限を返す。
  return { token, expiresAt };
}