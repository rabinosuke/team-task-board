import { hasLineBreak } from "@team-task-board/validation/visible-text";
import { isUuid } from "@team-task-board/validation";

// 既存のログイン情報は正規化・切り詰めを行わない。
export function isLoginField(value: unknown): value is string {
  return typeof value === "string" && value !== "" && !hasLineBreak(value);
}

// Cookie名を変えるときは、発行側と受け取る側を同時に切り替える。
export const EMPLOYEE_SESSION_COOKIE_NAME = "task_board_employee_session";

// ログインに使用するコードと、ログイン後に受け取る内部IDを区別する。
export type EmployeeIdentity = {
  companyId: string;
  employeeId: string;
};

export type CurrentEmployee = EmployeeIdentity & {
  isCompanyAdmin: boolean;
};

export type EmployeeSessionResponse = { viewer: CurrentEmployee };

// 通信相手のJSONは実行時にも確認する。不正な応答は未ログインと区別する。
export function readCurrentEmployee(body: unknown): CurrentEmployee {
  const viewer = body && typeof body === "object" && "viewer" in body
    ? body.viewer
    : null;
  if (
    !viewer || typeof viewer !== "object" ||
    !("companyId" in viewer) || !isUuid(viewer.companyId) ||
    !("employeeId" in viewer) || !isUuid(viewer.employeeId) ||
    !("isCompanyAdmin" in viewer) || typeof viewer.isCompanyAdmin !== "boolean"
  ) {
    throw new Error("社員セッションの応答形式が正しくありません");
  }

  // 受け取ったJSONから、利用する3項目だけを渡す。
  return {
    companyId: viewer.companyId,
    employeeId: viewer.employeeId,
    isCompanyAdmin: viewer.isCompanyAdmin,
  };
}
