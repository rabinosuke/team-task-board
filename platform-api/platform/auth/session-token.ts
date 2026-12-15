import { createHash, randomBytes } from "node:crypto";

// 32バイト分の乱数を、URLやCookieで使える文字列に変換する。
// Base64URLは1文字が6ビット。末尾の「=」を付けないため、32バイトなら43文字。
const TOKEN_BYTES = 32;
const TOKEN_LENGTH = Math.ceil((TOKEN_BYTES * 8) / 6);

export function createSessionToken(): string {
  return randomBytes(TOKEN_BYTES).toString("base64url");
}

// ここでは長さと文字種だけを確認する。期限と失効の確認はDB検索で行う。
export function isSessionToken(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length === TOKEN_LENGTH &&
    /^[A-Za-z0-9_-]+$/.test(value)
  );
}

// Cookieに入れるトークンを、DBで照合できるハッシュ文字列にする。
export function hashSessionToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}
