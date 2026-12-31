import { isUuid } from "@team-task-board/validation";
import { isIsoDateTime } from "@team-task-board/validation/iso-date-time";
import { validEmail } from "./employee-registration";
import { readDirectory, readDirectoryEmployee, type DirectoryEmployee } from "./employees";

export const invitationLabels = { uninvited: "未招待", invited: "招待済み", active: "利用開始済み" };
export const inviteHours = 24;
export const invitationSentAtHeader = "Invitation-Sent-At";
export function readInvitationSentAt(headers: Headers) {
  const sentAt = headers.get(invitationSentAtHeader);
  return isIsoDateTime(sentAt) ? sentAt : null;
}
export type InvitationEmployee = DirectoryEmployee & {
  email: string;
  invitedAt: string | null;
  status: keyof typeof invitationLabels;
  expired: boolean;
};
export type InvitationDirectory = { viewerEmployeeId: string; employees: InvitationEmployee[] };
export type InvitationChange = { expectedViewerEmployeeId: string; target: InvitationEmployee };

export function canInvite(row: InvitationEmployee) {
  return validEmail(row.email) && (row.status === "uninvited" || (row.status === "invited" && row.expired));
}

// 画面の再表示と送信直前の確認で、同じ対象・宛先・発行回であることを照合する。
export function sameInvitation(a: InvitationEmployee, b: InvitationEmployee) {
  return a.employeeId === b.employeeId && a.employeeCode === b.employeeCode && a.name === b.name &&
    a.email === b.email && a.status === b.status && a.invitedAt === b.invitedAt && a.expired === b.expired;
}

function readTarget(value: unknown): InvitationEmployee | null {
  const employee = readDirectoryEmployee(value);
  if (!employee || !value || typeof value !== "object" ||
      !("email" in value) || typeof value.email !== "string" ||
      !("invitedAt" in value) || !("expired" in value) || typeof value.expired !== "boolean" ||
      !("status" in value)) return null;
  const { invitedAt, status, expired } = value;
  if (invitedAt !== null && !isIsoDateTime(invitedAt)) return null;
  if (status !== "active" && status !== "uninvited" && status !== "invited") return null;
  if ((expired && status !== "invited") || (status === "uninvited" && invitedAt !== null) ||
      (status === "invited" && invitedAt === null)) return null;
  return { ...employee, email: value.email, status, invitedAt, expired };
}

export function readInvitationDirectory(value: unknown): InvitationDirectory {
  const data = readDirectory(value, readTarget);
  if (!data.employees.some(row => row.employeeId === data.viewerEmployeeId && row.status === "active")) {
    throw new Error("招待一覧の本人を確認できません。");
  }
  return data;
}

export function parseInvitationChange(value: unknown): InvitationChange | null {
  if (!value || typeof value !== "object" || Object.keys(value).length !== 2 ||
      !("expectedViewerEmployeeId" in value) || !isUuid(value.expectedViewerEmployeeId) || !("target" in value)) return null;
  if (!value.target || typeof value.target !== "object" || Object.keys(value.target).length !== 7) return null;
  const target = readTarget(value.target);
  if (!target || !canInvite(target)) return null;
  return { expectedViewerEmployeeId: value.expectedViewerEmployeeId.toLowerCase(), target };
}

export const passwordHint = "15〜128文字で入力してください。";
export function validInitialPassword(value: unknown): value is string {
  if (typeof value !== "string" || value.length > 256 || !value.trim() || /[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) return false;
  const length = Array.from(value).length;
  return length >= 15 && length <= 128;
}
