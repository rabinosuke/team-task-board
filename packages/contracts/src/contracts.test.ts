import { expect, test } from "vitest";
import { readCurrentEmployee } from "./auth";
import { readTeam, readTeams } from "./teams";
import { WORK_STATUSES } from "./tickets";

const viewer = {
  companyId: "03163b80-fabd-499e-b381-77b8741f5f9f",
  employeeId: "a692fa0d-0194-4f3a-9b47-a67f82855105",
  isCompanyAdmin: false,
};
const team = {
  teamId: "aac9c055-4fdd-4ab0-8d94-b4de01684ccc",
  name: "開発チーム",
  role: "member",
};

test("社員情報は内部IDと管理者フラグの3項目だけを渡す", () => {
  expect(readCurrentEmployee({ viewer: { ...viewer, extra: "ignored" } })).toEqual(viewer);
});

test("社員情報が欠けている場合や内部ID・権限の形式が違う場合は失敗する", () => {
  for (const value of [null, {}, { ...viewer, companyId: "code" },
    { ...viewer, employeeId: 1 }, { ...viewer, isCompanyAdmin: "false" }]) {
    expect(() => readCurrentEmployee({ viewer: value })).toThrow();
  }
});

test("チーム詳細と一覧で両方の役割と所属0件を受け取れる", () => {
  const leader = { ...team, role: "leader" };
  expect(readTeam({ team })).toEqual(team);
  expect(readTeams({ teams: [leader] })).toEqual([leader]);
  expect(readTeams({ teams: [] })).toEqual([]);
});

test("不正なチームが混ざった場合は一覧を空と扱わない", () => {
  expect(() => readTeams({ teams: [team, { ...team, role: "owner" }] })).toThrow();
  expect(() => readTeam({ team: { ...team, teamId: "abc" } })).toThrow();
  expect(() => readTeams({})).toThrow();
});

test("作業フェーズの値と列の順番を維持する", () => {
  expect(WORK_STATUSES).toEqual(["todo", "in_progress", "done"]);
});
