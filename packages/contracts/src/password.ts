import { hasVisibleText } from "./employee-registration.ts";

export type PasswordResetRequest = { companyId: string; employeeId: string };
export type PasswordPurpose = "invite" | "password_reset";
export const resetMinutes = 30;
export const resendMinutes = 1;
export const loginCodeLimit = 1024;

// 照合用の短い表示だけを届ける。受付番号はパスワード設定の認証には使わない。
export function resetReceipt(operationId: string) {
  const code = operationId.slice(0, 13).replace("-", "").toUpperCase();
  return [code.slice(0, 4), code.slice(4, 8), code.slice(8, 12)].join("-");
}

export function loginCodeTooLong(value: string) {
  return value.length > loginCodeLimit * 2 || Array.from(value).length > loginCodeLimit;
}

// ログイン時と同じ識別子を使う。空白や先頭の0を削らない。
export function validLoginCode(value: unknown): value is string {
  return typeof value === "string" && !loginCodeTooLong(value) &&
    !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(value) && hasVisibleText(value);
}

export function readResetRequest(body: unknown): PasswordResetRequest | null {
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 2 ||
      !("companyId" in body) || !validLoginCode(body.companyId) ||
      !("employeeId" in body) || !validLoginCode(body.employeeId)) return null;
  return { companyId: body.companyId, employeeId: body.employeeId };
}

export const passwordHint = "15〜128文字で入力してください。";
export function validNewPassword(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 256 || !value.trim() || /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) return false;
  const length = Array.from(value).length;
  return length >= 15 && length <= 128;
}
