import { expect, test } from "vitest";
import { readResetRequest, resetReceipt, validNewPassword } from "./password";

test("受付番号は操作IDの先頭12桁を4桁ずつ大文字で表示する", () => {
  expect(resetReceipt("abcd78ef-1234-4000-8000-000000000000")).toBe("ABCD-78EF-1234");
});

test("再設定のIDは元の文字列を保持し、宛先指定・空欄・改行・不可視文字だけの値を拒否する", () => {
  const request = { companyId: "0001", employeeId: " A  カ\u3099　" };
  expect(readResetRequest(request)).toEqual(request);
  for (const value of [null, 1, [], {}, "", " ", "　", "\u0301\u200b", "\u2800", "\t01", "1\r2", "3\n", "\u2028", "4\ud800"]) {
    for (const field of ["companyId", "employeeId"]) {
      expect(readResetRequest({ ...request, [field]: value })).toBeNull();
    }
  }
  for (const body of [null, [], "1", { companyId: "1" }, { employeeId: "2" }, { ...request, email: "other@example.test" }]) {
    expect(readResetRequest(body)).toBeNull();
  }
});

test("初回・再設定のパスワードは文字数で検査し、空白のみ・制御文字・単独サロゲートを拒否する", () => {
  expect(validNewPassword("字".repeat(15))).toBe(true);
  expect(validNewPassword("🔑".repeat(128))).toBe(true);
  for (const input of [null, " ".repeat(15), "a".repeat(14), "🔑".repeat(129), "x".repeat(15) + "\n",
    "x".repeat(15) + "\ud800"]) expect(validNewPassword(input)).toBe(false);
});

test("旧IDは各1024コードポイントまで受け付ける。正規化や切り詰めで別人のIDに変えない", () => {
  for (const name of ["companyId", "employeeId"]) {
    const limit = "𠮷".repeat(1024);
    const codes = { companyId: "0", employeeId: "1", [name]: limit };
    expect(readResetRequest(codes)).toEqual(codes);
    expect(readResetRequest({ ...codes, [name]: limit + "a" })).toBeNull();
    expect(readResetRequest({ ...codes, [name]: "カ\u3099".repeat(513) })).toBeNull();
  }
});
