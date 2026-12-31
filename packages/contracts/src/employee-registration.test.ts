import { randomUUID } from "node:crypto";
import { expect, test } from "vitest";
import { hasInvisibleCodeCharacter, parseEmployeeRegistration, validateRegistration } from "./employees";

const expectedViewerEmployeeId = randomUUID();
const input = { expectedViewerEmployeeId, employeeCode: "0001", name: "登録 花子", email: "e+1@example.test" };

test("社員IDを文字列のまま保持し、前後の空白を除く", () => {
  expect(parseEmployeeRegistration({ ...input, employeeCode: " 0001 ", name: "　登録 花子　",
    expectedViewerEmployeeId: expectedViewerEmployeeId.toUpperCase(), email: " e+1@example.test " })).toEqual(input);
});

test("不正な型、本人ID、余分な管理項目と制御文字を拒否する", () => {
  for (const body of [null, [], {}, ...[{ expectedViewerEmployeeId: "X" }, { employeeCode: 1 }, { name: " " },
    { email: null }, { isCompanyAdmin: true }, { companyId: randomUUID() }, { name: "名\n" },
    { employeeCode: "\0" }, { name: "\ud800" }].map(change => ({ ...input, ...change }))]) {
    expect(parseEmployeeRegistration(body)).toBeNull();
  }
  expect(validateRegistration({ employeeCode: "", name: 1, email: "" })).toMatchObject({
    ok: false, errors: { employeeCode: expect.any(String), name: expect.any(String), email: expect.any(String) },
  });
});

test("社員ID64文字・氏名100文字・メール254文字と各上限の直後を判定する", () => {
  const fields = { employeeCode: "0".repeat(64), name: "𠮷".repeat(100),
    email: "a".repeat(64) + "@" + ("b".repeat(62) + ".").repeat(2) + "c".repeat(63) };
  expect(fields.email.length).toBe(254);
  expect(validateRegistration(fields).ok).toBe(true);
  for (const [key, value] of Object.entries(fields)) {
    expect(validateRegistration({ ...fields, [key]: value + "x" }).ok).toBe(false);
  }
});

test("メールの区切り、空白、ドメインの不備を検出する", () => {
  for (const email of ["a@b", "a@@b.com", "a b@test.jp", "a..b@test.jp", "a@-b.com", "a@b..com", ".a@x.jp",
    "a@x.jp\n", "a".repeat(65) + "@example.test"]) {
    expect(parseEmployeeRegistration({ ...input, email })).toBeNull();
  }
});

test("社員IDと同名判定の共通文字クラスがUnicodeの不可視文字と一致する", () => {
  const invisible = /[\p{Default_Ignorable_Code_Point}\p{Cf}\u2800]/u;
  const differences: string[] = [];
  for (let point = 0; point <= 0x10ffff; point++) {
    const char = String.fromCodePoint(point);
    if (hasInvisibleCodeCharacter(char) !== invisible.test(char)) differences.push("U+" + point.toString(16));
  }
  expect(differences).toEqual([]);
});

test("社員IDの途中は単独の半角空白だけ許し、連続空白・不可視文字は拒否する", () => {
  expect(parseEmployeeRegistration({ ...input, employeeCode: "　A 001　" })?.employeeCode).toBe("A 001");
  for (const space of ["  ", "\u3000", "\u00a0", "\u200b", "\u2060", "\u200e", "\ufe0f", "\ufeff", "\u2800"]) {
    expect(parseEmployeeRegistration({ ...input, employeeCode: "A" + space + "001" })).toBeNull();
  }
  expect(parseEmployeeRegistration({ ...input, employeeCode: "\ufeff001" })).toBeNull();
});

test("空白・表示されない文字だけのIDと氏名を拒否し、氏名の異体字・結合文字は保持する", () => {
  for (const blank of ["\u200b", " \u2060　", "\u200d", "\u0301", "\u3164", "\u2800", "\uFE0F"]) {
    expect(validateRegistration({ ...input, employeeCode: blank, name: blank })).toMatchObject({
      ok: false, errors: { employeeCode: expect.any(String), name: expect.any(String) },
    });
  }
  const name = "葛\u{E0100}城　Jose\u0301";
  expect(parseEmployeeRegistration({ ...input, name })?.name).toBe(name);
});

test("入力の前後を除き、社員IDだけNFCで統一する。全角・半角を区別し、長さは統一後に判定", () => {
  const name = "カ\u3099ラス";
  expect(parseEmployeeRegistration({ ...input, name, employeeCode: "　Ａカ\u3099-01 " }))
    .toMatchObject({ name, employeeCode: "Ａガ-01" });
  expect(parseEmployeeRegistration({ ...input, employeeCode: "カ\u3099".repeat(64) })?.employeeCode).toBe("ガ".repeat(64));
  expect(parseEmployeeRegistration({ ...input, employeeCode: "カ\u3099".repeat(65) })).toBeNull();
});
