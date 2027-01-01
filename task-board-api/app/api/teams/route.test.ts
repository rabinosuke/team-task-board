import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import { getCurrentEmployee } from "../../../platform/get-current-employee";
import { canCreateTeam } from "../../../teams/can-create-team";
import { findTeamForEmployee, listTeamsForEmployee } from "../../../teams/list-teams-for-employee";
import { GET as getTeam } from "./[teamId]/route";
import { GET as getTeams } from "./route";

vi.mock("../../../platform/get-current-employee", () => ({ getCurrentEmployee: vi.fn() }));
vi.mock("../../../teams/can-create-team", () => ({ canCreateTeam: vi.fn() }));
vi.mock("../../../teams/list-teams-for-employee", () => ({
  listTeamsForEmployee: vi.fn(),
  findTeamForEmployee: vi.fn(),
}));

const snapshot = {};
vi.mock("@team-task-board/db-client", () => ({
  getDb: () => ({ transaction: (run: (tx: object) => unknown) => run(snapshot) }),
}));

const employee = {
  companyId: "bb381108-b046-41b2-b94f-417cba912327",
  employeeId: "300bec96-3bd9-4e09-b29b-eeac18cdcdd7",
  isCompanyAdmin: false,
};
const team = {
  teamId: "cf8c282a-e5d6-4056-8f42-7c9f81ebdb11",
  name: "開発チーム",
  role: "leader",
} as const;
const request = new NextRequest("http://board/api/teams");

beforeEach(() => {
  vi.mocked(getCurrentEmployee).mockResolvedValue(employee);
  vi.mocked(listTeamsForEmployee).mockResolvedValue([]);
  vi.mocked(canCreateTeam).mockResolvedValue(false);
  vi.mocked(findTeamForEmployee).mockResolvedValue(team);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.resetAllMocks();
});

function detail(teamId: string = team.teamId) {
  return getTeam(request, { params: Promise.resolve({ teamId }) });
}

test("未認証なら一覧も詳細も401で、ID検査やDB検索に進まない", async () => {
  vi.mocked(getCurrentEmployee).mockResolvedValue(null);
  for (const response of [await getTeams(request), await detail("invalid")]) {
    expect(response.status).toBe(401);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
  }
  expect(listTeamsForEmployee).not.toHaveBeenCalled();
  expect(canCreateTeam).not.toHaveBeenCalled();
  expect(findTeamForEmployee).not.toHaveBeenCalled();
});

test("所属0件でもチーム作成権限を返す", async () => {
  vi.mocked(canCreateTeam).mockResolvedValue(true);
  const response = await getTeams(request);
  expect(response.status).toBe(200);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(await response.json()).toEqual({
    teams: [],
    viewerEmployeeId: employee.employeeId,
    permissions: { isCompanyAdmin: false, canCreateTeam: true },
  });
  expect(getCurrentEmployee).toHaveBeenCalledTimes(1);
  expect(listTeamsForEmployee).toHaveBeenCalledWith(employee, snapshot);
  expect(canCreateTeam).toHaveBeenCalledWith(employee, snapshot);
});

test("会社管理者やチームリーダーでも作成権限を自動付与しない", async () => {
  vi.mocked(getCurrentEmployee).mockResolvedValue({ ...employee, isCompanyAdmin: true });
  vi.mocked(listTeamsForEmployee).mockResolvedValue([team]);
  expect(await (await getTeams(request)).json()).toEqual({
    teams: [team],
    viewerEmployeeId: employee.employeeId,
    permissions: { isCompanyAdmin: true, canCreateTeam: false },
  });
});

test("一覧の権限検索に失敗したら空一覧や権限なしに置き換えず503を返す", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  vi.mocked(canCreateTeam).mockRejectedValue(new Error("DB unavailable"));
  const response = await getTeams(request);
  expect(response.status).toBe(503);
  expect(response.headers.get("Cache-Control")).toBe("no-store");
});

test("詳細では所属確認済みのチームだけを返す", async () => {
  const response = await detail();
  expect(response.status).toBe(200);
  expect(await response.json()).toEqual({ team });
  expect(getCurrentEmployee).toHaveBeenCalledTimes(1);
  expect(findTeamForEmployee).toHaveBeenCalledTimes(1);
  expect(findTeamForEmployee).toHaveBeenCalledWith(employee, team.teamId);
  expect(canCreateTeam).not.toHaveBeenCalled();
});

test("不正なIDも所属なしも同じ404を返す", async () => {
  const invalid = await detail("invalid");
  expect(invalid.status).toBe(404);
  expect(findTeamForEmployee).not.toHaveBeenCalled();
  vi.mocked(findTeamForEmployee).mockResolvedValue(null);
  const missing = await detail();
  expect(missing.status).toBe(404);
  expect(await missing.json()).toEqual(await invalid.json());
});
