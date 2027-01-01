import { createHash } from "node:crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import { validEmail } from "@team-task-board/contracts/employee-registration";
import { resendMinutes, type PasswordResetRequest } from "@team-task-board/contracts/password";
import { getDb } from "@team-task-board/db-client";
import { employees } from "@/db/schema/accounts";
import { employeeAuthTokens as tokens } from "@/db/schema/employee-auth-tokens";
import { passwordResetOperations as operations } from "@/db/schema/password-reset-operations";
import { employeeIsActive } from "./employee-activation";
import { findEmployeeForLogin } from "./find-employee-for-login";
import { issuePasswordLink } from "./password-link";
import { sendPasswordResetMail } from "./password-mail";

export async function requestPasswordReset({ companyId, employeeId }: PasswordResetRequest, operationId: string) {
  const match = await findEmployeeForLogin(companyId, employeeId);
  if (!match) return;
  const id = match.employeeId;
  const hash = createHash("sha256").update(JSON.stringify([companyId, employeeId])).digest("hex");
  return getDb().transaction(async tx => {
    // 社員を先に確保し、先行処理が確定した後の宛先・利用状態・直近の発行を使う。
    const [employee] = await tx.select({ email: employees.email, active: employeeIsActive })
      .from(employees).where(eq(employees.id, id)).for("update");
    if (!employee?.active || !validEmail(employee.email)) return;
    // 同じ操作の確定を待ち、再送・別人への流用をどちらも送信前に止める。
    // 1分未満の抑止も確定することで、後から届いた同じ操作でリンクを入れ替えない。
    const reserved = await tx.execute(sql`
      INSERT INTO ${operations} (operation_id, employee_id, operation_hash)
      VALUES (${operationId}, ${id}, ${hash})
      ON CONFLICT (operation_id) DO NOTHING RETURNING operation_id`);
    if (!reserved.rows.length) {
      const [previous] = await tx.select({ id: operations.employeeId, hash: operations.operationHash })
        .from(operations).where(eq(operations.operationId, operationId));
      return previous?.id === id && previous.hash === hash ? "replayed" as const : "reused" as const;
    }
    const [recent] = await tx.select({ id: tokens.id }).from(tokens).where(and(
      eq(tokens.employeeId, id), eq(tokens.purpose, "password_reset"),
      gt(tokens.createdAt, sql`statement_timestamp() - ${resendMinutes} * interval '1 minute'`),
    )).limit(1);
    if (recent) return "suppressed" as const;

    const secret = await issuePasswordLink(tx, id, "password_reset");
    // SMTP受付前の失敗なら以前のリンクを使える状態に戻す。
    await sendPasswordResetMail(employee.email, secret, operationId);
    return "sent" as const;
  });
}
