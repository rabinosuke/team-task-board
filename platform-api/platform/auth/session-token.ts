import { createHash } from "node:crypto";

// Cookieに入れるトークンを、DBで照合できるハッシュ文字列にする。
export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}