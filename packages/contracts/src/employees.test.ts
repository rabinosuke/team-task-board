import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { readEmployeeDirectory } from "./employees";

const viewerEmployeeId = randomUUID();
const viewer = { employeeId: viewerEmployeeId, name: "同名", employeeCode: "0001" };
const other = { ...viewer, employeeId: randomUUID(), employeeCode: "0002" };

test("社員IDの先頭の0を保ち、同姓同名の別社員と区別する", () => {
  expect(readEmployeeDirectory({ viewerEmployeeId, employees: [{ ...viewer, extra: 1 }, other] }))
    .toEqual({ viewerEmployeeId, employees: [viewer, other] });
});

test("本人不在、ID重複、同一社員コード、型不正を受け付けない", () => {
  for (const employees of [[other], [viewer, { ...other, employeeId: viewerEmployeeId.toUpperCase() }],
    [viewer, { ...other, employeeCode: viewer.employeeCode }], [viewer, { ...other, name: null }], [null]]) {
    expect(() => readEmployeeDirectory({ viewerEmployeeId, employees })).toThrow();
  }
});

test("空白だけの旧氏名でも他の社員を含めて一覧を読める。社員IDの空欄は拒否する", () => {
  for (const name of ["", " ", "　", "\u200b"]) {
    const employees = [viewer, { ...other, name }];
    expect(readEmployeeDirectory({ viewerEmployeeId, employees }).employees).toEqual(employees);
  }
  expect(() => readEmployeeDirectory({ viewerEmployeeId, employees: [{ ...viewer, employeeCode: " " }] })).toThrow();
});
