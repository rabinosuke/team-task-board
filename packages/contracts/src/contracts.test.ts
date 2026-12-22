import { expect, test } from "vitest";
import { readCurrentEmployee } from "./auth";

const viewer = {
  companyId: "03163b80-fabd-499e-b381-77b8741f5f9f",
  employeeId: "a692fa0d-0194-4f3a-9b47-a67f82855105",
  isCompanyAdmin: false,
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
