import { EMPLOYEE_SESSION_COOKIE_NAME } from "./auth.ts";

// サーバー同士のGET専用。送信先は呼び出し元の設定から受け取る。
// Cookieを転送するので、送信先の変更・リダイレクトを許可しない。
export function fetchWithEmployeeSession(
  origin: string | undefined,
  path: `/api/${string}` | `/internal/${string}`,
  token: string,
): Promise<Response> {
  if (!origin) {
    throw new Error("APIの接続先が設定されていません");
  }

  const base = new URL(origin);
  const url = new URL(path, base);
  if ((base.protocol !== "http:" && base.protocol !== "https:") || url.origin !== base.origin) {
    throw new Error("APIの送信先が正しくありません");
  }

  return fetch(url, {
    method: "GET",
    headers: {
      Cookie: `${EMPLOYEE_SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    },
    cache: "no-store",
    redirect: "error",
    signal: AbortSignal.timeout(5_000),
  });
}
