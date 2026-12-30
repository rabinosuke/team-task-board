import { isUuid } from "@team-task-board/validation";
import { isVersion, readSettings, record, type SettingsMember, type TeamSettings } from "@team-task-board/board-contracts/settings";
import type { WorkStatus } from "./ticket-base";

export type Candidate = { employeeId: string; name: string; returning: boolean };
export type HandoffTicket = {
  id: string;
  ticketNo: number;
  title: string;
  workStatus: Exclude<WorkStatus, "done">;
  assigneeEmployeeId: string;
  archived: boolean;
};
export type DirectoryMember = SettingsMember & { isActivated: boolean };
export type TeamMembers = Omit<TeamSettings, "members"> & {
  members: DirectoryMember[];
  candidates: Candidate[];
  handoffs: HandoffTicket[];
};
const ACTIONS = ["add", "remove", "promote", "demote"] as const;
export type MembershipChange = {
  action: typeof ACTIONS[number];
  employeeId: string;
  version: number;
  expectedViewerEmployeeId: string;
};

export function parseMembershipChange(value: unknown): MembershipChange | null {
  if (!record(value) || Object.keys(value).length !== 4) return null;
  const { employeeId, expectedViewerEmployeeId, version } = value;
  const action = ACTIONS.find(item => item === value.action);
  if (!action || !isUuid(employeeId) ||
    !isUuid(expectedViewerEmployeeId) || !isVersion(version)) return null;
  return { action, employeeId: employeeId.toLowerCase(), expectedViewerEmployeeId: expectedViewerEmployeeId.toLowerCase(), version };
}

export function isActiveLeader(member: DirectoryMember) {
  return member.role === "leader" && member.isActivated;
}

// 旧データに利用開始前のリーダーがいても、後任には数えない。
export function isLastLeader(members: DirectoryMember[], target: DirectoryMember) {
  return target.role === "leader" && !members.some(m =>
    isActiveLeader(m) && m.employeeId !== target.employeeId);
}

function isCandidate(row: unknown): row is Candidate {
  return record(row) && isUuid(row.employeeId) && typeof row.name === "string" &&
    row.name.trim() !== "" && typeof row.returning === "boolean";
}

function isHandoff(row: unknown): row is HandoffTicket {
  return record(row) && isUuid(row.id) && isUuid(row.assigneeEmployeeId) &&
    typeof row.ticketNo === "number" && Number.isSafeInteger(row.ticketNo) && row.ticketNo > 0 &&
    typeof row.title === "string" && row.title.trim() !== "" && typeof row.archived === "boolean" &&
    (row.workStatus === "todo" || row.workStatus === "in_progress");
}

export function readMembers(value: unknown, teamId: string): TeamMembers {
  const settings = readSettings(value, teamId);
  const { members } = settings;
  if (!members.every((row): row is DirectoryMember => "isActivated" in row && typeof row.isActivated === "boolean")) {
    throw new Error("社員の利用開始状態を確認できません。");
  }
  const active = new Set(members.map(m => m.employeeId.toLowerCase()));
  if (!record(value) || !Array.isArray(value.candidates) || !value.candidates.every(isCandidate) ||
    new Set(value.candidates.map(c => c.employeeId.toLowerCase())).size !== value.candidates.length ||
    value.candidates.some(c => active.has(c.employeeId.toLowerCase())) ||
    !Array.isArray(value.handoffs) || !value.handoffs.every(isHandoff) ||
    new Set(value.handoffs.map(t => t.id.toLowerCase())).size !== value.handoffs.length ||
    value.handoffs.some(t => !active.has(t.assigneeEmployeeId.toLowerCase()))) {
    throw new Error("メンバー情報の応答形式が正しくありません。");
  }
  return { ...settings, members, candidates: value.candidates, handoffs: value.handoffs };
}
