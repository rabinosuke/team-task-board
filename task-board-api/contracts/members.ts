import { isUuid } from "@team-task-board/validation";
import { isVersion, readSettings, record, type TeamSettings } from "./settings";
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
export type TeamMembers = TeamSettings & { candidates: Candidate[]; handoffs: HandoffTicket[] };
export type MembershipChange = {
  action: "add" | "remove";
  employeeId: string;
  version: number;
  expectedViewerEmployeeId: string;
};

export function parseMembershipChange(value: unknown): MembershipChange | null {
  if (!record(value) || Object.keys(value).length !== 4) return null;
  const { action, employeeId, expectedViewerEmployeeId, version } = value;
  if ((action !== "add" && action !== "remove") || !isUuid(employeeId) ||
    !isUuid(expectedViewerEmployeeId) || !isVersion(version)) return null;
  return { action, employeeId: employeeId.toLowerCase(), expectedViewerEmployeeId: expectedViewerEmployeeId.toLowerCase(), version };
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
  const active = new Set(settings.members.map(m => m.employeeId.toLowerCase()));
  if (!record(value) || !Array.isArray(value.candidates) || !value.candidates.every(isCandidate) ||
    new Set(value.candidates.map(c => c.employeeId.toLowerCase())).size !== value.candidates.length ||
    value.candidates.some(c => active.has(c.employeeId.toLowerCase())) ||
    !Array.isArray(value.handoffs) || !value.handoffs.every(isHandoff) ||
    new Set(value.handoffs.map(t => t.id.toLowerCase())).size !== value.handoffs.length ||
    value.handoffs.some(t => !active.has(t.assigneeEmployeeId.toLowerCase()))) {
    throw new Error("メンバー情報の応答形式が正しくありません。");
  }
  return { ...settings, candidates: value.candidates, handoffs: value.handoffs };
}
