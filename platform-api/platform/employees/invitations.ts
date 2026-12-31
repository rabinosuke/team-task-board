import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { CurrentEmployee } from "@team-task-board/contracts/auth";
import { getDb } from "@team-task-board/db-client";
import { lockCompanyAdmin } from "@team-task-board/db-client/lock-company-admin";
import { readSnapshot } from "@team-task-board/db-client/read-snapshot";
import {
  canInvite, inviteHours, sameInvitation, type InvitationChange, type InvitationDirectory, type InvitationEmployee,
} from "@team-task-board/contracts/invitations";
import { companies, employees } from "@/db/schema/accounts";
import { adminEvents } from "@/db/schema/admin-events";
import { employeeAuthTokens as tokens } from "@/db/schema/employee-auth-tokens";
import { findActiveEmployeeSession } from "../auth/find-active-employee-session";
import { employeeIsActive } from "../auth/employee-activation";
import { createSessionToken, hashSessionToken } from "../auth/session-token";
import { sendInvitationMail } from "./invitation-mail";

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

function openInvite(employeeId: string | typeof employees.id) {
  return and(eq(tokens.employeeId, employeeId), eq(tokens.purpose, "invite"), isNull(tokens.usedAt), isNull(tokens.revokedAt));
}

function directoryQuery(tx: Transaction) {
  return tx.select({
    employeeId: employees.id, employeeCode: employees.employeeCode, name: employees.fullName,
    email: employees.email, invitedAt: employees.invitedAt, active: employeeIsActive,
    valid: sql<boolean>`exists (select 1 from ${tokens} where ${openInvite(employees.id)}
      and ${tokens.expiresAt} > statement_timestamp())`,
  }).from(employees);
}

function invitation(row: Awaited<ReturnType<typeof directoryQuery>>[number]): InvitationEmployee {
  const { employeeId, employeeCode, name, email, invitedAt, active, valid } = row;
  const status = active ? "active" : invitedAt ? "invited" : "uninvited";
  return { employeeId, employeeCode, name, email, invitedAt: invitedAt?.toISOString() ?? null,
    status, expired: status === "invited" && !valid };
}

export function listInvitations(token: string | undefined): Promise<InvitationDirectory | "forbidden" | null> {
  return getDb().transaction(async tx => {
    const viewer = await findActiveEmployeeSession(token, tx);
    if (!viewer) return null;
    if (!viewer.isCompanyAdmin) return "forbidden";
    const rows = await directoryQuery(tx).where(eq(employees.companyId, viewer.companyId))
      .orderBy(asc(employees.employeeCode), asc(employees.id));
    return { viewerEmployeeId: viewer.employeeId, employees: rows.map(invitation) };
  }, readSnapshot);
}

export async function inviteEmployee(token: string | undefined, viewer: CurrentEmployee, change: InvitationChange) {
  const { companyId, employeeId: actorEmployeeId } = viewer;
  if (!viewer.isCompanyAdmin || actorEmployeeId !== change.expectedViewerEmployeeId) return "forbidden";
  const employeeId = change.target.employeeId;

  return getDb().transaction(async tx => {
    if (!await lockCompanyAdmin(tx, companyId, actorEmployeeId)) return "forbidden" as const;
    const target = and(eq(employees.id, employeeId), eq(employees.companyId, companyId));
    // 初回設定と同じ社員行を先に確保する。待機中に確定した招待も次のSELECTで読み直す。
    const [locked] = await tx.select({ id: employees.id }).from(employees).where(target).for("update");
    if (!locked) return "missing" as const;
    const active = await findActiveEmployeeSession(token, tx);
    if (!active) return "login" as const;
    if (!active.isCompanyAdmin || active.employeeId !== actorEmployeeId || active.companyId !== companyId) {
      return "forbidden" as const;
    }
    const [row] = await directoryQuery(tx).where(target);
    const current = invitation(row);
    if (!canInvite(current) || !sameInvitation(change.target, current)) return "changed" as const;
    const [company] = await tx.select({ companyCode: companies.companyCode }).from(companies).where(eq(companies.id, companyId));

    const secret = createSessionToken();
    await tx.update(tokens).set({ revokedAt: sql`clock_timestamp()` }).where(openInvite(employeeId));
    // 列単位でINSERTを許可された項目だけを指定する。
    await tx.execute(sql`
      INSERT INTO ${tokens} (employee_id, purpose, token_hash, created_at, expires_at)
      VALUES (${employeeId}, 'invite', ${hashSessionToken(secret)}, statement_timestamp(),
        statement_timestamp() + ${inviteHours} * interval '1 hour')`);
    await tx.execute(sql`
      INSERT INTO ${adminEvents} (company_id, actor_employee_id, target_employee_id, event_type, occurred_at, after_values)
      VALUES (${companyId}, ${sql.param(actorEmployeeId, adminEvents.actorEmployeeId)}, ${employeeId},
        ${current.expired ? "employee_reinvited" : "employee_invited"},
        clock_timestamp(), '{"invitationStatus":"invited"}'::jsonb)`);
    // SMTP失敗なら発行と履歴も取り消す。DBの確定に失敗したメールのリンクは利用できない。
    await sendInvitationMail({ companyCode: company.companyCode, employeeCode: current.employeeCode, email: current.email }, secret);
    const [issued] = await tx.update(employees).set({ invitedAt: sql`clock_timestamp()` }).where(target)
      .returning({ invitedAt: employees.invitedAt });
    if (!issued?.invitedAt) throw new Error("招待日時を記録できませんでした。");
    return { invitedAt: issued.invitedAt.toISOString() };
  });
}
