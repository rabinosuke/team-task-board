import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { NextRequest } from "next/server";
import { expect, test, vi } from "vitest";
import { EMPLOYEE_SESSION_COOKIE_NAME } from "@team-task-board/contracts/auth";
import { closeDb } from "@team-task-board/db-client";
import { openTestSetupDb } from "@team-task-board/db-client/testing";
import { companies, employees, operators } from "@/db/schema/accounts";
import { employeeSessions } from "@/db/schema/sessions";
import { createEmployeeSession } from "@/platform/auth/create-employee-session";
import * as session from "@/platform/auth/find-active-employee-session";
import { GET } from "./route";

function request(token: string) {
  return GET(new NextRequest("http://platform/api/employees", {
    headers: { Cookie: EMPLOYEE_SESSION_COOKIE_NAME + "=" + token },
  }));
}

const dbTest = test.skipIf(process.env.RUN_DB_TESTS !== "1");

type Fixture = {
  db: Awaited<ReturnType<typeof openTestSetupDb>>;
  company: string;
  admin: string;
  member: string;
  token: string;
};

async function withDirectory(run: (fixture: Fixture) => Promise<void>) {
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
        employeeCode: id === admin ? "001" : "002", fullName: "同名", email: id + "@example.test",
        passwordHash: "unused", activatedAt: new Date(),
      })));
    });
    const { token } = await createEmployeeSession(admin);
    await run({ db, company, admin, member, token });
  } finally {
    await db.transaction(async tx => {
      await tx.delete(employeeSessions).where(inArray(employeeSessions.employeeId, [admin, member]));
      await tx.delete(employees).where(inArray(employees.companyId, [company, other]));
      await tx.delete(companies).where(inArray(companies.id, [company, other]));
      await tx.delete(operators).where(eq(operators.id, operator));
    }).finally(() => Promise.all([db.$client.end(), closeDb()]));
  }
}

dbTest("会社管理者だけが所属にかかわらず自社社員の公開項目を読める", () =>
  withDirectory(async ({ admin, member, token }) => {
    expect((await request("")).status).toBe(401);
    const result = await request(token);
    expect(result.status).toBe(200);
    expect(result.headers.get("Cache-Control")).toBe("no-store");
    expect(await result.json()).toEqual({ viewerEmployeeId: admin, employees: [
      { employeeId: admin, employeeCode: "001", name: "同名" },
      { employeeId: member, employeeCode: "002", name: "同名" },
    ] });
    const denied = await request((await createEmployeeSession(member)).token);
    expect(denied.status).toBe(403);
    expect(await denied.json()).not.toHaveProperty("employees");
  }));

dbTest("本人の照合直後に別接続で追加した社員は、次のリクエストの一覧から表示する", () =>
  withDirectory(async ({ db, company, admin, member, token }) => {
    const added = randomUUID();
    const read = session.findActiveEmployeeSession;
    // 実際のセッション照合後、一覧のSELECTより前に別接続で更新を確定する。
    const lookup = vi.spyOn(session, "findActiveEmployeeSession").mockImplementationOnce(async (...args) => {
      const viewer = await read(...args);
      await db.insert(employees).values({
        id: added, companyId: company, employeeCode: "003", fullName: "追加社員", email: added + "@example.test",
      });
      return viewer;
    });
    try {
      const response = await request(token);
      expect(lookup).toHaveBeenCalledOnce();
      expect(response.status).toBe(200);
      const ids = async (result: Response) => (await result.json()).employees.map((row: { employeeId: string }) => row.employeeId);
      expect(await ids(response)).toEqual([admin, member]);
      const next = await request(token);
      expect(next.status).toBe(200);
      expect(await ids(next)).toEqual([admin, member, added]);
    } finally {
      lookup.mockRestore();
    }
  }));
