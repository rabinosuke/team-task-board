import type { PasswordPurpose, PasswordResetRequest } from "@team-task-board/contracts/password";

async function post(path: string, data: PasswordResetRequest | {
  token: string; password: string; confirmation: string;
}, signal?: AbortSignal, operationId?: string) {
  try {
    const timeout = AbortSignal.timeout(30000);
    const response = await fetch(path, {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(operationId && { "Idempotency-Key": operationId }) },
      body: JSON.stringify(data), cache: "no-store", redirect: "error",
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    return response.status;
  } catch {
    // 応答が届かなくても受付や設定が完了している場合がある。
    return null;
  }
}

export async function requestReset(codes: PasswordResetRequest, operationId: string, signal: AbortSignal) {
  const status = await post("/api/auth/forgot-password", codes, signal, operationId);
  if (status === 403) return "forbidden";
  if (status === 413) return "too-large";
  if (status === 202) return "accepted";
  if (status === 400) return "rejected";
  return "uncertain";
}

export async function setPassword(purpose: PasswordPurpose, token: string, password: string,
  confirmation: string, signal: AbortSignal) {
  const path = purpose === "invite" ? "/api/auth/activate" : "/api/auth/reset-password";
  // 再設定はリンクを切り替えた後も、他タブへの通知のため確定結果を待つ。
  const status = await post(path, { token, password, confirmation }, purpose === "invite" ? signal : undefined);
  if (status === 403) return "forbidden";
  if (status === 204) return "done";
  if (status === 400) return "rejected";
  if (status === 410) return "invalid";
  return "uncertain";
}
