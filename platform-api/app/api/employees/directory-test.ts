import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { test } from "vitest";
import { closeDb } from "@team-task-board/db-client";
import { openTestSetupDb } from "@team-task-board/db-client/testing";
import { companies, employees, operators } from "@/db/schema/accounts";
import { employeeSessions } from "@/db/schema/sessions";
import { createEmployeeSession } from "@/platform/auth/create-employee-session";
import { employeeRegistrationOperations as operations } from "@/db/schema/employee-registration";
import { adminEvents } from "@/db/schema/admin-events";
import { passwordResetOperations } from "@/db/schema/password-reset-operations";
import { employeeAuthTokens as tokens } from "@/db/schema/employee-auth-tokens";

export const dbTest = test.skipIf(process.env.RUN_DB_TESTS !== "1");

export type Fixture = {
  db: Awaited<ReturnType<typeof openTestSetupDb>>;
  company: string;
  other: string;
  admin: string;
  member: string;
  token: string;
};

export async function withDirectory(run: (fixture: Fixture) => Promise<void>, memberCode = "002") {
  const db = await openTestSetupDb("test_app");
  const operator = randomUUID(), company = randomUUID(), other = randomUUID();
  const admin = randomUUID(), member = randomUUID(), outsider = randomUUID();
  try {
    await db.transaction(async tx => {
      await tx.insert(operators).values({ id: operator, email: operator + "@example.test", passwordHash: "unused" });
      await tx.insert(companies).values([company, other].map(id => ({
        id, companyCode: id, name: "一覧確認", createdByOperatorId: operator,
      })));
      await tx.insert(employees).values([admin, member, outsider].map(id => ({
        id, companyId: id === outsider ? other : company, isCompanyAdmin: id === admin,
        employeeCode: id === admin ? "001" : memberCode, fullName: "同名", email: id + "@example.test",
        passwordHash: "unused", activatedAt: new Date(),
      })));
    });
    const { token } = await createEmployeeSession(admin);
    await run({ db, company, other, admin, member, token });
  } finally {
    await db.transaction(async tx => {
      await tx.delete(operations).where(inArray(operations.actorEmployeeId, [admin, member]));
      await tx.delete(adminEvents).where(inArray(adminEvents.companyId, [company, other]));
      await tx.delete(employeeSessions).where(inArray(employeeSessions.employeeId, [admin, member]));
      const ids = tx.select({ id: employees.id }).from(employees).where(inArray(employees.companyId, [company, other]));
      await tx.delete(passwordResetOperations).where(inArray(passwordResetOperations.employeeId, ids));
      await tx.delete(tokens).where(inArray(tokens.employeeId, ids));
      await tx.delete(employees).where(inArray(employees.companyId, [company, other]));
      await tx.delete(companies).where(inArray(companies.id, [company, other]));
      await tx.delete(operators).where(eq(operators.id, operator));
    }).finally(() => Promise.all([db.$client.end(), closeDb()]));
  }
}
