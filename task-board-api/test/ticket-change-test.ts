import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, vi } from "vitest";
import type { openTestSetupDb } from "@team-task-board/db-client/testing";
import { tickets } from "../db/schema/tickets";

type SetupDb = Awaited<ReturnType<typeof openTestSetupDb>>;
type Employee = { companyId: string; id: string };

// セッション照合のみを置き換え、権限判定と保存にはテスト用DBを使う。
export function login(employee: Employee, isCompanyAdmin = false) {
  const viewer = { companyId: employee.companyId, employeeId: employee.id, isCompanyAdmin };
  vi.stubEnv("PLATFORM_API_ORIGIN", "http://platform-api:3000");
  vi.stubGlobal("fetch", async () => Response.json({ viewer }));
  return viewer;
}

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

export function patchRequest(teamId: string, path: string, body: unknown, site = "same-origin", cookie = "sample") {
  return new NextRequest(`http://board/api/teams/${teamId}/tickets/${path}`, {
    method: "PATCH",
    headers: { Cookie: "task_board_employee_session=" + cookie, "sec-fetch-site": site },
    body: JSON.stringify(body),
  });
}

export async function addTicket(db: SetupDb, teamId: string, leader: Employee, fields: Partial<typeof tickets.$inferInsert> = {}) {
  const id = randomUUID();
  await db.insert(tickets).values({
    id, teamId, ticketNo: 1, createdByEmployeeId: leader.id, title: "担当確認",
    approvalStatus: "not_required", workStatus: "todo", ...fields,
  });
  return id;
}
