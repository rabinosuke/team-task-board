import { createHash } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import type { CurrentEmployee } from "@team-task-board/contracts/auth";
import type { CsvRow, EmployeeRegistration } from "@team-task-board/contracts/employees";
import { getDb } from "@team-task-board/db-client";
import { lockCompanyAdmin } from "@team-task-board/db-client/lock-company-admin";
import { employees } from "@/db/schema/accounts";
import { adminEvents } from "@/db/schema/admin-events";
import { employeeRegistrationOperations as operations } from "@/db/schema/employee-registration";
import { findActiveEmployeeSession } from "../auth/find-active-employee-session";

export type Registration = EmployeeRegistration | { expectedViewerEmployeeId: string; rows: CsvRow[] };

class DuplicateEmployeeCode extends Error {
  constructor(readonly lines: number[]) { super(); }
}

export async function registerEmployee(
  token: string | undefined, viewer: CurrentEmployee, input: Registration, operationId: string,
) {
  const { employeeId: actorEmployeeId, companyId } = viewer;
  if (!viewer.isCompanyAdmin || actorEmployeeId !== input.expectedViewerEmployeeId) return "forbidden";
  const rows = "rows" in input ? input.rows : [{ line: 1, fields: input }];
  const values = rows.map(({ fields }) => ({ code: fields.employeeCode, name: fields.name, email: fields.email }));
  // 手入力の既存の操作IDを引き続き照合する。CSVは行順と正規化済みの3項目で識別する。
  const payload = "rows" in input ? [companyId, "csv", values] : [companyId, input.employeeCode, input.name, input.email];
  const operationHash = createHash("sha256").update(JSON.stringify(payload)).digest("hex");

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
      // 逆順のCSVも同じ順で一意キーを確保する。未挿入が1人でもあれば操作IDごと取り消す。
      const created = await tx.execute<{ id: string; employee_code: string }>(sql`
        INSERT INTO ${employees} (company_id, employee_code, full_name, email)
        SELECT ${companyId}::uuid, r.code, r.name, r.email
        FROM jsonb_to_recordset(${JSON.stringify(values)}::jsonb) AS r(code text, name text, email text)
        WHERE NOT EXISTS (
          SELECT 1 FROM ${employees} e
          WHERE e.company_id = ${companyId} AND normalize(e.employee_code, NFC) = r.code
        )
        ORDER BY r.code
        ON CONFLICT (company_id, employee_code) DO NOTHING RETURNING id, employee_code`);
      if (created.rows.length !== rows.length) {
        const inserted = new Set(created.rows.map(row => row.employee_code));
        throw new DuplicateEmployeeCode(rows.filter(row => !inserted.has(row.fields.employeeCode)).map(row => row.line));
      }
      await tx.execute(sql`
        INSERT INTO ${adminEvents} (company_id, actor_employee_id, target_employee_id, event_type, occurred_at, after_values)
        SELECT ${companyId}::uuid, ${sql.param(actorEmployeeId, adminEvents.actorEmployeeId)}::uuid,
          t.id::uuid, 'employee_registered', clock_timestamp(), '{"invitationStatus":"uninvited","isCompanyAdmin":false}'::jsonb
        FROM jsonb_array_elements_text(${JSON.stringify(created.rows.map(row => row.id))}::jsonb) AS t(id)`);
      return "created" as const;
    });
  } catch (error) {
    if (error instanceof DuplicateEmployeeCode) return { duplicateLines: error.lines };
    throw error;
  }
}
