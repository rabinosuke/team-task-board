import { randomUUID } from "node:crypto";
import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { getCurrentEmployee } from "../../../../../../../../platform/get-current-employee";
import { findTeamForEmployee } from "../../../../../../../../teams/list-teams-for-employee";
import { getTicketAttachment } from "../../../../../../../../tickets/get-ticket-attachment";
import { GET } from "./route";

vi.mock("../../../../../../../../platform/get-current-employee");
vi.mock("../../../../../../../../teams/list-teams-for-employee");
vi.mock("../../../../../../../../tickets/get-ticket-attachment");

const viewer = { companyId: randomUUID(), employeeId: randomUUID(), isCompanyAdmin: false };
const params = { teamId: randomUUID(), ticketId: randomUUID(), attachmentId: randomUUID() };

beforeEach(() => {
  vi.mocked(getCurrentEmployee).mockResolvedValue(viewer);
  vi.mocked(findTeamForEmployee).mockResolvedValue({ teamId: params.teamId, name: "開発", role: "member" });
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

async function download() {
  const response = await GET(new NextRequest("http://board/"), { params: Promise.resolve(params) });
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  return response;
}

test("日本語のファイル名を保ち、JSONに変換せずファイル本体を返す", async () => {
  const bytes = Buffer.from([0, 255, 10]);
  vi.mocked(getTicketAttachment).mockResolvedValue({ fileName: "資料 (1).pdf", bytes });
  const response = await download();
  expect(getTicketAttachment).toHaveBeenCalledWith(viewer, params.teamId, params.ticketId, params.attachmentId);
  expect(response.status).toBe(200);
  expect(response.headers.get("Content-Disposition")).toBe("attachment; filename*=UTF-8''%E8%B3%87%E6%96%99%20%281%29.pdf");
  expect(response.headers.get("Content-Type")).toBe("application/octet-stream");
  expect(response.headers.get("X-Content-Type-Options")).toBe("nosniff");
  expect(Buffer.from(await response.arrayBuffer())).toEqual(bytes);
});

test("未認証は401、未所属は404でファイルを読まない", async () => {
  vi.mocked(getCurrentEmployee).mockResolvedValueOnce(null);
  expect((await download()).status).toBe(401);
  expect(findTeamForEmployee).not.toHaveBeenCalled();
  vi.mocked(findTeamForEmployee).mockResolvedValueOnce(null);
  expect((await download()).status).toBe(404);
  expect(getTicketAttachment).not.toHaveBeenCalled();
});

test("閲覧対象外は404、保管先の障害は内部情報を含まない503", async () => {
  vi.mocked(getTicketAttachment).mockResolvedValueOnce(null);
  expect((await download()).status).toBe(404);
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(getTicketAttachment).mockRejectedValueOnce(new Error("private-path"));
  const response = await download();
  expect(response.status).toBe(503);
  expect(await response.text()).not.toContain("private-path");
});
