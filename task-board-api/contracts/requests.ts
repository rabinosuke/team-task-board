import { isUuid } from "@team-task-board/validation";
import { isTicketAttachmentList, type TicketAttachment } from "./attachments";
import { readTeam, type TeamSummary } from "./teams";
import { isContent, isStoredDueDate, type TicketContent } from "./ticket-content";
import { isAssigneeOption, type AssigneeOption } from "./tickets";

export const REQUEST_STATUSES = ["pending", "returned", "approved", "withdrawn", "rejected"] as const;
export type RequestStatus = (typeof REQUEST_STATUSES)[number];
export const REQUEST_LABELS: Record<RequestStatus, string> = {
  pending: "承認待ち", returned: "差し戻し", approved: "承認済み", withdrawn: "取り下げ済み", rejected: "却下",
};
export const REQUEST_EVENTS = ["requested", "returned", "resubmitted", "approved", "withdrawn", "rejected"] as const;
export type RequestEvent = {
  eventType: (typeof REQUEST_EVENTS)[number];
  actorName: string | null;
  occurredAt: string;
  reason: string | null;
  before: TicketContent | null;
  after: TicketContent | null;
};
export type RequestSummary = {
  id: string;
  ticketNo: number;
  title: string;
  status: RequestStatus;
  applicantName: string;
  applicantActive: boolean;
  mine: boolean;
  createdAt: string;
};
export type RequestsResponse = {
  team: TeamSummary & { viewerEmployeeId: string };
  canReview: boolean;
  requests: RequestSummary[];
};
export type RequestDetail = RequestSummary & TicketContent & {
  version: string;
  canReview: boolean;
  assigneeOptions: AssigneeOption[];
  attachments: TicketAttachment[];
  events: RequestEvent[];
};

// 脱退者が再提出できない差し戻しは、承認権限者が理由を残して終了できる。
// 閲覧の可否と割り振り権限はAPIで別途確認する。
export function requestActions(row: Pick<RequestSummary, "status" | "mine" | "applicantActive">, canReview: boolean) {
  const reviewer = canReview && !row.mine;
  const review = reviewer && row.status === "pending";
  return {
    approve: review,
    return: review && row.applicantActive,
    reject: reviewer && !row.applicantActive && (row.status === "pending" || row.status === "returned"),
    withdraw: row.mine && row.status === "pending",
    resubmit: row.mine && row.status === "returned",
  };
}

export type Decision = { version: string } & (
  | { action: "approve"; assigneeEmployeeId: string | null }
  | { action: "return" | "reject"; reason: string }
  | { action: "withdraw" }
);

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function isVersion(value: unknown): value is string {
  return typeof value === "string" && /^\d{1,20}$/.test(value);
}

export function isDecision(value: unknown): value is Decision {
  if (!record(value) || !isVersion(value.version)) return false;
  const count = Object.keys(value).length;
  if (value.action === "withdraw") return count === 2;
  if (count !== 3) return false;
  if (value.action === "approve") return value.assigneeEmployeeId === null || isUuid(value.assigneeEmployeeId);
  return (value.action === "return" || value.action === "reject") &&
    typeof value.reason === "string" && !!value.reason.trim() && !value.reason.includes("\0");
}

function timestamp(value: unknown) {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function isSummary(v: unknown): v is RequestSummary & Record<string, unknown> {
  return record(v) && isUuid(v.id) && typeof v.ticketNo === "number" && Number.isSafeInteger(v.ticketNo) && v.ticketNo > 0 &&
    typeof v.title === "string" && !!v.title.trim() && REQUEST_STATUSES.some(s => s === v.status) &&
    typeof v.applicantName === "string" && typeof v.applicantActive === "boolean" &&
    typeof v.mine === "boolean" && (!v.mine || v.applicantActive) && timestamp(v.createdAt);
}

export function readRequests(body: unknown): RequestsResponse {
  const team = readTeam(body);
  if (!record(body) || !record(body.team) || !isUuid(body.team.viewerEmployeeId) ||
      typeof body.canReview !== "boolean" || !Array.isArray(body.requests) ||
      !body.requests.every(isSummary) || body.requests.some(r => !body.canReview && !r.mine) ||
      new Set(body.requests.map(r => r.id)).size !== body.requests.length) {
    throw new Error("申請一覧の応答形式が正しくありません。");
  }
  return { team: { ...team, viewerEmployeeId: body.team.viewerEmployeeId }, canReview: body.canReview, requests: body.requests };
}

export function isSnapshot(value: unknown): value is TicketContent {
  return isContent(value) && !!value.title.trim() && isStoredDueDate(value.dueDate);
}

function isEvent(v: unknown): v is RequestEvent {
  if (!record(v) || !REQUEST_EVENTS.some(type => type === v.eventType) ||
    !(v.actorName === null || typeof v.actorName === "string") || !timestamp(v.occurredAt)) return false;
  const reason = v.eventType === "returned" || v.eventType === "rejected";
  if (v.reason !== null && (!reason || typeof v.reason !== "string")) return false;
  if (v.eventType !== "resubmitted") return v.before === null && v.after === null;
  return (v.before === null || isSnapshot(v.before)) && (v.after === null || isSnapshot(v.after));
}

export function readRequestDetail(body: unknown, id: string): RequestDetail {
  const row = record(body) ? body.request : null;
  if (!record(row) || !isSummary(row) || row.id !== id || !isVersion(row.version) ||
      typeof row.canReview !== "boolean" || (!row.mine && !row.canReview) ||
      !isStoredDueDate(row.dueDate) || !(row.description === null || typeof row.description === "string") ||
      !Array.isArray(row.assigneeOptions) || !row.assigneeOptions.every(isAssigneeOption) ||
      new Set(row.assigneeOptions.map(option => option.employeeId)).size !== row.assigneeOptions.length ||
      (row.assigneeOptions.length && (row.mine || row.status !== "pending")) ||
      !isTicketAttachmentList(row.attachments) || row.attachments.some(a => a.canDelete) ||
      !Array.isArray(row.events) || !row.events.every(isEvent)) {
    throw new Error("申請詳細の応答形式が正しくありません。");
  }
  return row as RequestDetail;
}
