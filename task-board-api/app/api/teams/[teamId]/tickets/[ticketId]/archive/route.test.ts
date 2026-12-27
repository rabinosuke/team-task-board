import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { getCurrentEmployee } from "../../../../../../../platform/get-current-employee";
import { findTeamForEmployee } from "../../../../../../../teams/list-teams-for-employee";
import { changeTicketArchive } from "../../../../../../../tickets/change-ticket-archive";
import { patchRequest } from "../../../../../../../test/ticket-change-test";
import { PATCH } from "./route";

vi.mock("../../../../../../../platform/get-current-employee");
vi.mock("../../../../../../../teams/list-teams-for-employee");
vi.mock("../../../../../../../tickets/change-ticket-archive");

const teamId = randomUUID();
const archive = { action: "archive", expectedArchivedAt: null };

beforeEach(() => {
  vi.mocked(getCurrentEmployee).mockResolvedValue({
    companyId: randomUUID(), employeeId: randomUUID(), isCompanyAdmin: false,
  });
  vi.mocked(findTeamForEmployee).mockResolvedValue({ teamId, name: "確認", role: "member" });
});

afterEach(() => { vi.restoreAllMocks(); vi.resetAllMocks(); });

async function patch(ticketId: string, body: unknown = archive, site = "same-origin") {
  const request = patchRequest(teamId, ticketId + "/archive", body, site);
  const response = await PATCH(request, { params: Promise.resolve({ teamId, ticketId }) });
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  return response;
}

test("認証・送信元・ID・操作の形式を確認してから保存する", async () => {
  vi.mocked(getCurrentEmployee).mockResolvedValueOnce(null);
  expect((await patch("invalid")).status).toBe(401);
  expect(findTeamForEmployee).not.toHaveBeenCalled();
  expect((await patch(randomUUID(), archive, "cross-site")).status).toBe(403);
  expect((await patch("invalid")).status).toBe(404);
  expect((await patch(randomUUID(), { ...archive, action: "restore" })).status).toBe(400);
  expect(changeTicketArchive).not.toHaveBeenCalled();
});

test("DB障害時は503を返す", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(changeTicketArchive).mockRejectedValueOnce(new Error("DB error"));
  expect((await patch(randomUUID())).status).toBe(503);
});
