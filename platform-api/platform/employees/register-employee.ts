import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { CurrentEmployee } from "@team-task-board/contracts/auth";
import type { EmployeeRegistration } from "@team-task-board/contracts/employees";
import { getDb } from "@team-task-board/db-client";
import { lockCompanyAdmin } from "@team-task-board/db-client/lock-company-admin";
import { employees } from "@/db/schema/accounts";
import { adminEvents } from "@/db/schema/admin-events";
import { employeeRegistrationOperations as operations } from "@/db/schema/employee-registration";
import { findActiveEmployeeSession } from "../auth/find-active-employee-session";

class DuplicateEmployeeCode extends Error {}

export async function registerEmployee(
  token: string | undefined, viewer: CurrentEmployee, input: EmployeeRegistration, operationId: string,
) {
  const { employeeId: actorEmployeeId, companyId } = viewer;
  const { employeeCode, name, email } = input;
  if (!viewer.isCompanyAdmin || actorEmployeeId !== input.expectedViewerEmployeeId) return "forbidden";
  const operationHash = createHash("sha256").update(JSON.stringify([companyId, employeeCode, name, email])).digest("hex");

  try {
    return await getDb().transaction(async tx => {
      if (!await lockCompanyAdmin(tx, companyId, actorEmployeeId)) return "forbidden" as const;
      const active = await findActiveEmployeeSession(token, tx);
      if (!active) return "login" as const;
      if (!active.isCompanyAdmin || active.employeeId !== actorEmployeeId || active.companyId !== companyId) {
        return "forbidden" as const;
      }

      // 同時送信では先行トランザクションの確定を待つ。取り消された操作は再試行できる。
      const [reserved] = await tx.insert(operations).values({ actorEmployeeId, operationId, operationHash })
        .onConflictDoNothing().returning({ id: operations.operationId });
      if (!reserved) {
        const [previous] = await tx.select({ hash: operations.operationHash }).from(operations)
          .where(and(eq(operations.actorEmployeeId, actorEmployeeId), eq(operations.operationId, operationId)));
        return previous?.hash === operationHash ? "replayed" as const : "reused" as const;
      }

      // 旧データの分解表記も照合する。新規同士の競合はNFCで保存し会社内の一意制約で止める。
      const created = await tx.execute<{ id: string }>(sql`
        INSERT INTO ${employees} (company_id, employee_code, full_name, email)
        SELECT ${companyId}::uuid, ${employeeCode}, ${name}, ${email}
        WHERE NOT EXISTS (
          SELECT 1 FROM ${employees}
          WHERE company_id = ${companyId} AND normalize(employee_code, NFC) = ${employeeCode}
        )
        ON CONFLICT (company_id, employee_code) DO NOTHING RETURNING id`);
      const employeeId = created.rows[0]?.id;
      // 先に予約した操作IDも取り消す。
      if (!employeeId) throw new DuplicateEmployeeCode();
      await tx.execute(sql`
        INSERT INTO ${adminEvents} (company_id, actor_employee_id, target_employee_id, event_type, occurred_at, after_values)
        VALUES (${companyId}, ${sql.param(actorEmployeeId, adminEvents.actorEmployeeId)}, ${employeeId}, 'employee_registered', clock_timestamp(),
          '{"invitationStatus":"uninvited","isCompanyAdmin":false}'::jsonb)`);
      return "created" as const;
    });
  } catch (error) {
    if (error instanceof DuplicateEmployeeCode) return "duplicate";
    throw error;
  }
}
