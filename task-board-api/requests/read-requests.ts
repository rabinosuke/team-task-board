import { readSnapshot } from "../db/read-snapshot";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";
import { getDb } from "@team-task-board/db-client";
import {
  REQUEST_EVENTS, isSnapshot, type RequestDetail, type RequestEvent, type RequestSummary,
} from "@team-task-board/board-contracts/requests";
import { memberNames } from "../teams/member-names";
import { tickets } from "../db/schema/tickets";
import { ticketAttachments, ticketEvents } from "../db/schema/ticket-creation";
import { listActiveAssignees } from "../teams/list-assignee-options";
import { activeTicketAttachment } from "../tickets/ticket-query-conditions";
import { readAttachmentFile } from "../tickets/get-ticket-attachment";
import { applicant, requestAccess, requestVersion } from "./request-access";

type Reader = Pick<ReturnType<typeof getDb>, "select">;
type Access = NonNullable<Awaited<ReturnType<typeof requestAccess>>>;

// 承認後に本文が編集されても、申請画面には承認時の内容を残す。
const approval = sql`select e.after_values from ticket_events e
  where e.ticket_id = ${tickets.id} and e.event_type = 'approved'
  order by e.occurred_at desc, e.id desc limit 1`;

function summaries(db: Reader, access: Access, id?: string) {
  const employees = memberNames(access.companyId, access.teamId);
  return db.select({
    id: tickets.id, ticketNo: tickets.ticketNo, createdAt: tickets.createdAt,
    title: sql<string>`case when ${tickets.approvalStatus} = 'approved'
      then coalesce((${approval})->>'title', ${tickets.title}) else ${tickets.title} end`,
    status: tickets.approvalStatus, applicantName: employees.fullName,
    applicantActive: access.applicantActive, mine: access.mine,
  }).from(tickets)
    .innerJoin(applicant, access.applicant)
    .innerJoin(employees, and(eq(employees.id, applicant.employeeId), eq(employees.companyId, applicant.companyId)))
    .where(and(access.visible, id ? eq(tickets.id, id) : undefined))
    .orderBy(desc(tickets.createdAt), desc(tickets.ticketNo));
}

function summary(row: Awaited<ReturnType<typeof summaries>>[number]): RequestSummary {
  if (row.status === "not_required") throw new Error("直接起票は申請ではありません。");
  return { ...row, status: row.status, createdAt: row.createdAt.toISOString() };
}

// 再提出できない申請の大きな添付は解析しない。保存時は行ロック後に再判定する。
export function revisionAccess(employee: EmployeeIdentity, teamId: string, id: string) {
  return getDb().transaction(async db => {
    const access = await requestAccess(db, employee, teamId);
    if (!access) return "missing";
    const [row] = await db.select({ mine: access.mine, status: tickets.approvalStatus })
      .from(tickets).where(and(access.visible, eq(tickets.id, id)));
    if (!row) return "missing";
    if (!row.mine) return "forbidden";
    return row.status === "returned" ? "allowed" : "conflict";
  }, readSnapshot);
}

export function listRequests(employee: EmployeeIdentity, teamId: string, reader?: Reader) {
  async function read(db: Reader) {
    const access = await requestAccess(db, employee, teamId);
    if (!access) return null;
    return { canReview: access.canReview, requests: (await summaries(db, access)).map(summary) };
  }
  return reader ? read(reader) : getDb().transaction(read, readSnapshot);
}

async function history(db: Reader, employee: EmployeeIdentity, teamId: string, ticketId: string) {
  const employees = memberNames(employee.companyId, teamId);
  const rows = await db.select({
    eventType: ticketEvents.eventType, actorName: employees.fullName, occurredAt: ticketEvents.occurredAt,
    reason: ticketEvents.reason, before: ticketEvents.beforeValues, after: ticketEvents.afterValues,
  }).from(ticketEvents)
    .leftJoin(employees, and(eq(employees.id, ticketEvents.actorEmployeeId), eq(employees.companyId, employee.companyId)))
    .where(and(eq(ticketEvents.ticketId, ticketId), inArray(ticketEvents.eventType, REQUEST_EVENTS)))
    .orderBy(asc(ticketEvents.occurredAt), asc(ticketEvents.id));

  // JSONの中身をそのまま公開しない。過去に記録されていない修正内容は補完しない。
  const events = rows.map((row): RequestEvent => {
    const eventType = REQUEST_EVENTS.find(type => type === row.eventType);
    if (!eventType) throw new Error("未定義の申請操作です。");
    return {
      eventType, actorName: row.actorName, occurredAt: row.occurredAt.toISOString(),
      reason: eventType === "returned" || eventType === "rejected" ? row.reason : null,
      before: eventType === "resubmitted" && isSnapshot(row.before) ? row.before : null,
      after: eventType === "resubmitted" && isSnapshot(row.after) ? row.after : null,
    };
  });
  const approved = rows.findLast(row => row.eventType === "approved")?.after;
  return { events, approved: isSnapshot(approved) ? approved : null };
}

// 申請中に削除した旧ファイルも、承認後に追加した作業資料も申請の添付に含めない。
const submittedAttachment = and(activeTicketAttachment, sql`not exists (
  select 1 from ticket_events e where e.ticket_id = ${tickets.id} and e.event_type = 'approved'
    and e.occurred_at < ${ticketAttachments.uploadedAt}
)`);

export function getRequestDetail(employee: EmployeeIdentity, teamId: string, id: string): Promise<RequestDetail | null> {
  return getDb().transaction(async db => {
    const access = await requestAccess(db, employee, teamId);
    if (!access) return null;
    const [row] = await summaries(db, access, id);
    if (!row) return null;

    // 同じ読み取り時点で、閲覧できた1件だけに本文・履歴・添付を付ける。
    const [content] = await db.select({
      description: tickets.description, dueDate: tickets.dueOn, version: requestVersion,
    }).from(tickets).where(eq(tickets.id, id));
    const { events, approved } = await history(db, employee, teamId, id);
    const employees = memberNames(employee.companyId, teamId);
    const files = await db.select({
      id: ticketAttachments.id, fileName: ticketAttachments.fileName, uploadedAt: ticketAttachments.uploadedAt,
      sizeBytes: ticketAttachments.sizeBytes, uploaderName: employees.fullName,
    }).from(tickets).innerJoin(ticketAttachments, submittedAttachment)
      .leftJoin(employees, and(eq(employees.id, ticketAttachments.uploadedByEmployeeId), eq(employees.companyId, employee.companyId)))
      .where(eq(tickets.id, id)).orderBy(asc(ticketAttachments.uploadedAt), asc(ticketAttachments.id));
    const assigneeOptions = access.canAssign && !row.mine && row.status === "pending"
      ? await listActiveAssignees(employee, teamId, db) : [];
    return {
      ...summary(row), ...content, ...(row.status === "approved" ? approved : null),
      canReview: access.canReview, events, assigneeOptions,
      attachments: files.map(file => ({ ...file, canDelete: false, uploadedAt: file.uploadedAt.toISOString() })),
    };
  }, readSnapshot);
}

export async function getRequestAttachment(employee: EmployeeIdentity, teamId: string, id: string, attachmentId: string) {
  const file = await getDb().transaction(async db => {
    const access = await requestAccess(db, employee, teamId);
    if (!access) return null;
    const [item] = await db.select({
      storageKey: ticketAttachments.storageKey, fileName: ticketAttachments.fileName, sizeBytes: ticketAttachments.sizeBytes,
    }).from(tickets).innerJoin(ticketAttachments, submittedAttachment)
      .where(and(access.visible, eq(tickets.id, id), eq(ticketAttachments.id, attachmentId)));
    return item;
  }, readSnapshot);
  return file ? readAttachmentFile(file) : null;
}
