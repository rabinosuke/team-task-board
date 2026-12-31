import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import {
  canInvite, parseInvitationChange, readInvitationDirectory, readInvitationSentAt, sameInvitation,
  validInitialPassword, type InvitationEmployee,
} from "./invitations";

const viewerEmployeeId = randomUUID();
const viewer: InvitationEmployee = { employeeId: viewerEmployeeId, employeeCode: "001", name: "社員",
  status: "active", expired: false, invitedAt: null, email: "admin@example.test" };
const row: InvitationEmployee = { ...viewer, employeeCode: "002", employeeId: randomUUID(), status: "uninvited" };
const invited: InvitationEmployee = { ...row, status: "invited", invitedAt: new Date().toISOString() };

test("本人・同一ID・日時と招待状態の整合を確認し、応答の余分な項目は渡さない", () => {
  const read = (...employees: unknown[]) => readInvitationDirectory({ viewerEmployeeId, employees });
  expect(read(viewer, { ...row, extra: true })).toEqual({ viewerEmployeeId, employees: [viewer, row] });
  for (const invalid of [viewer, { ...row, expired: true }, { ...invited, invitedAt: null },
    { ...row, status: "finished" }, { ...row, email: null }, { ...invited, invitedAt: "not-a-date" }]) {
    expect(() => read(viewer, invalid)).toThrow();
  }
  expect(() => read(row)).toThrow();
  expect(() => read({ ...viewer, status: "uninvited" })).toThrow();
});

test("送信に成功した発行日時だけを取得し、欠落や不正な応答を区別する", () => {
  const headers = new Headers();
  expect(readInvitationSentAt(headers)).toBeNull();
  headers.set("Invitation-Sent-At", "not-a-date");
  expect(readInvitationSentAt(headers)).toBeNull();
  const issued = new Date().toISOString();
  headers.set("Invitation-Sent-At", issued);
  expect(readInvitationSentAt(headers)).toBe(issued);
});

test("初回と期限切れだけを送信対象とし、操作の追加項目・宛先不備を拒否する", () => {
  const parse = (target: unknown) => parseInvitationChange({ expectedViewerEmployeeId: viewerEmployeeId, target });
  for (const allowed of [row, { ...invited, expired: true }]) expect(parse(allowed)?.target).toEqual(allowed);
  for (const invalid of [viewer, invited, { ...row, extra: 1 }, { ...row, email: "no" }, null]) expect(parse(invalid)).toBeNull();
  expect(canInvite({ ...row, email: "a@example.test\n" })).toBe(false);
  expect(sameInvitation(row, { ...row })).toBe(true);
  for (const change of [{ employeeId: randomUUID() }, { name: "別" }, { employeeCode: "2" },
    { email: "other@example.test" }, { invitedAt: new Date(0).toISOString() }, { expired: true }, { status: "active" as const }]) {
    expect(sameInvitation(invited, { ...invited, ...change })).toBe(false);
  }
});

test("初回パスワードは文字数で検査し、空白のみ・制御文字・単独サロゲートを拒否する", () => {
  expect(validInitialPassword("字".repeat(15))).toBe(true);
  expect(validInitialPassword("🔑".repeat(128))).toBe(true);
  for (const input of [null, " ".repeat(15), "a".repeat(14), "🔑".repeat(129), "x".repeat(15) + "\n",
    "x".repeat(15) + "\ud800"]) expect(validInitialPassword(input)).toBe(false);
});
