import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { getCurrentEmployee } from "../../../../../../../platform/get-current-employee";
import { findTeamForEmployee } from "../../../../../../../teams/list-teams-for-employee";
import { getAttachmentPermissions, changeTicketAttachments } from "../../../../../../../tickets/change-ticket-attachments";
import { POST } from "./route";
import { DELETE } from "./[attachmentId]/route";

vi.mock("../../../../../../../platform/get-current-employee");
vi.mock("../../../../../../../teams/list-teams-for-employee");
vi.mock("../../../../../../../tickets/change-ticket-attachments");

const ids = { teamId: randomUUID(), ticketId: randomUUID(), attachmentId: randomUUID() };
const params = Promise.resolve(ids);
const url = `http://board/api/teams/${ids.teamId}/tickets/${ids.ticketId}/attachments`;

beforeEach(() => {
  vi.mocked(getCurrentEmployee).mockResolvedValue({
    companyId: randomUUID(), employeeId: randomUUID(), isCompanyAdmin: false,
  });
  vi.mocked(findTeamForEmployee).mockResolvedValue({ teamId: ids.teamId, name: "開発", role: "member" });
});

afterEach(() => vi.resetAllMocks());

test("追加・削除とも本人確認と送信元の確認を先に行う", async () => {
  const headers = { "sec-fetch-site": "cross-site" };
  const post = () => POST(new NextRequest(url, { method: "POST", headers }), { params });
  const remove = () => DELETE(new NextRequest(url + "/" + ids.attachmentId, { method: "DELETE", headers }), { params });
  expect((await post()).status).toBe(403);
  expect((await remove()).status).toBe(403);
  vi.mocked(getCurrentEmployee).mockResolvedValue(null);
  expect((await post()).status).toBe(401);
  expect((await remove()).status).toBe(401);
  expect(getAttachmentPermissions).not.toHaveBeenCalled();
  expect(changeTicketAttachments).not.toHaveBeenCalled();
});

test("対象外のチケットはファイルを読み込まず、不正な添付IDは保存処理を呼ばない", async () => {
  vi.mocked(getAttachmentPermissions).mockResolvedValue(null);
  const request = new NextRequest(url, { method: "POST" });
  const read = vi.spyOn(request, "formData");
  expect((await POST(request, { params })).status).toBe(404);
  expect(read).not.toHaveBeenCalled();
  const response = await DELETE(new NextRequest(url + "/invalid", { method: "DELETE" }), {
    params: Promise.resolve({ ...ids, attachmentId: "invalid" }),
  });
  expect(response.status).toBe(404);
  expect(changeTicketAttachments).not.toHaveBeenCalled();
});
