import { expect, test } from "vitest";
import {
  csvByteLimit, csvHeader, csvMessages, csvRowLimit, parseEmployeeCsv, readCsvConflicts, readCsvErrors,
  registeredCodeIssues, validateRegistration,
} from "./employees";

const parse = (text: string) => parseEmployeeCsv(new TextEncoder().encode(text));
const row = "010,山田,a@b.jp";
const good = csvHeader + "\n" + row;

test("BOM・列順・改行・引用符を扱い、手入力と同じ規則で値を整える", () => {
  for (const newline of ["\r\n", "\n", "\r"]) {
    const source = ['\ufeff"氏名",メールアドレス,社員ID', '" 佐藤, ""一"" ", a@b.jp , 00カ\u3099 ', ""].join(newline);
    expect(parse(source)).toEqual({
      rows: [{ line: 2, fields: { employeeCode: "00ガ", name: '佐藤, "一"', email: "a@b.jp" } }], issues: [],
    });
  }
});

test("Shift_JISとUTF-8で一致。UTF-8ヘッダーに続く破損バイトは文字化けさせない", () => {
  const bytes = Buffer.from("8ed088f549442c8e8196bc2c8381815b838b83418368838c83580d0a3031302c8e5293632c6140622e6a70", "hex");
  expect(parseEmployeeCsv(bytes)).toEqual(parse(good));
  for (const input of [Buffer.from([0x81]), Buffer.concat([Buffer.from(good), bytes])]) {
    expect(parseEmployeeCsv(input).issues[0].code).toBe("encoding");
  }
});

test("重複はエラー行も含めた全行。空欄・改行の後も実際の行番号を保つ", () => {
  const result = parse([csvHeader, 'ガ,"改\r\n行",a@b.jp', " カ\u3099 , ,bad", "ｶﾞ,山田,a@b.jp", "", ",,", ""].join("\r\n"));
  expect(result.issues).toEqual([
    { line: 2, code: "name" }, { line: 4, code: "name" }, { line: 4, code: "email" },
    { line: 6, code: "columns" }, { line: 7, code: "employeeCode" }, { line: 7, code: "name" },
    { line: 7, code: "email" }, { line: 2, code: "repeated" }, { line: 4, code: "repeated" },
  ]);
  expect(registeredCodeIssues(result.rows, ["カ\u3099"])).toEqual([{ line: 2, code: "taken" }, { line: 4, code: "taken" }]);
});

test.each([
  ["", "header"], ["社員ID,氏名,氏名", "header"], [csvHeader + ",権限", "header"],
  [csvHeader + "\n", "empty"], [good + ",", "columns"], [good + "\n\n", "columns"],
  [good + '"', "syntax"], [good + '\n"10', "syntax"], [good + '\n""x,y,a@b.jp', "syntax"],
  [good + '\n"10""', "syntax"], [good + '\n"10\r\n', "syntax"], [good + '\n"10,', "syntax"],
])("不正な構造を拒否 %j", (text, code) => {
  expect(parse(text).issues[0]?.code).toBe(code);
});

test("行数とバイト数の上限を含む。超過は拒否", () => {
  const full = csvHeader + Array.from({ length: csvRowLimit }, (_, i) => "\n" + i + ",名,a@b.jp").join("");
  expect(parse(full + "\n").issues).toEqual([]);
  expect(parse(full + "\n" + row).issues).toContainEqual({ line: csvRowLimit + 2, code: "limit" });
  const padded = good + " ".repeat(csvByteLimit - Buffer.byteLength(good));
  expect(parse(padded).issues).toEqual([]);
  expect(parse(padded + "\n").issues).toEqual([{ line: 1, code: "size" }]);
});

test("競合が送信済みの行だけを指すことを確認する", () => {
  const { rows } = parse(good);
  expect(readCsvConflicts([2], rows)).toEqual([{ line: 2, code: "taken" }]);
  for (const value of [undefined, [], [1], ["2"], [3], [2, 2]]) expect(readCsvConflicts(value, rows)).toBeNull();
});

test("APIの入力エラーで未知の理由、対象外の行、同じ不備の重複を表示しない", () => {
  const { rows } = parse(good);
  const field = { line: 2, code: "email" };
  const read = (issues: unknown) => readCsvErrors({ code: "invalid_csv", issues }, rows);
  expect(read([field])).toEqual([field]);
  for (const issues of [[], [field, field], [null], [{ line: 3, code: "email" }], [{ line: 2, code: "taken" }],
    [{ line: 1, code: "name" }], [{ line: 2, code: "constructor" }]]) expect(read(issues)).toBeNull();
});

test("構文エラーや件数超過で解析を止めても、それまでのID重複を全行に返す", () => {
  const duplicate = good + "\n" + row;
  for (const [tail, code] of [['\n"未完', "syntax"], ["\n" + Array.from({ length: csvRowLimit - 1 },
    (_, i) => "extra" + i + ",氏名,a@b.jp").join("\n"), "limit"]]) {
    const result = parse(duplicate + tail);
    expect(result.issues.filter(issue => issue.code === "repeated").map(issue => issue.line)).toEqual([2, 3]);
    expect(result.issues).toContainEqual({ line: code === "syntax" ? 4 : csvRowLimit + 2, code });
  }
});

test("UTF-8とShift_JISの破損は実際の物理行に表示し、先行行の重複を保持する", () => {
  const sjisHeader = Buffer.from("8ed088f549442c8e8196bc2c8381815b838b83418368838c8358", "hex");
  for (const header of [Buffer.from(csvHeader), Buffer.from("\ufeff" + csvHeader), sjisHeader]) {
    for (const separator of ["\r", "\n", "\r\n"]) {
      const data = Buffer.concat([header, Buffer.from((separator + "01,A,a@b.jp").repeat(2) + separator + "02,"), Buffer.from([0x81])]);
      const { issues } = parseEmployeeCsv(data);
      expect(issues).toContainEqual({ line: 4, code: "encoding" });
      expect(issues.filter(issue => issue.code === "repeated").map(issue => issue.line)).toEqual([2, 3]);
    }
  }
  expect(readCsvErrors({ code: "invalid_csv", issues: [{ line: 2, code: "encoding" }] }, parse(good).rows))
    .toEqual([{ line: 2, code: "encoding" }]);
});

test("引用中の改行の後で復号が止まっても、未読の閉じ引用符を不備としない", () => {
  const sjisHeader = Buffer.from("8ed088f549442c8e8196bc2c8381815b838b83418368838c8358", "hex");
  for (const header of [Buffer.from(csvHeader), sjisHeader]) {
    for (const eol of ["\r", "\n", "\r\n"]) {
      const prefix = Buffer.concat([header, Buffer.from(eol + "01,A,a@b.jp" + eol + "01,B,b@b.jp" + eol)]);
      const damaged = (record: string) => parseEmployeeCsv(Buffer.concat([prefix, Buffer.from(record), Buffer.from([0x81])]));
      const result = damaged('02,"C' + eol + 'D",c@b.');
      expect(result.rows.map(row => row.line)).toEqual([2, 3]);
      expect(result.issues).toEqual([
        { line: 5, code: "encoding" }, { line: 2, code: "repeated" }, { line: 3, code: "repeated" },
      ]);
      expect(damaged('02,"C"x,c@b.jp' + eol).issues).toContainEqual({ line: 4, code: "syntax" });
      const unclosed = parseEmployeeCsv(Buffer.concat([prefix, Buffer.from('02,"C' + eol)]));
      expect(unclosed.issues).toContainEqual({ line: 4, code: "syntax" });
    }
  }
});

test("不正なIDの不可視文字を保持し、同じ見た目の有効なIDに重複を誤表示しない", () => {
  for (const code of ["A\t", "\tA", "A\ufeff", "\ufeffA", "A\u200b"]) {
    const result = parse([csvHeader, code + ",確認,a@b.jp", "A,別人,b@b.jp", "A,別人,c@b.jp"].join("\n"));
    expect(result.rows[0].fields.employeeCode).toBe(code);
    expect(result.issues.some(issue => issue.line === 2)).toBe(true);
    expect(result.issues.filter(issue => issue.code === "repeated").map(issue => issue.line)).toEqual([3, 4]);
    expect(registeredCodeIssues(result.rows, ["A"]).map(issue => issue.line)).toEqual([3, 4]);
  }
  const invalidName = parse(csvHeader + "\n カ\u3099 , ,a@b.jp");
  expect(invalidName.rows[0].fields.employeeCode).toBe("ガ");
  expect(registeredCodeIssues(invalidName.rows, ["ガ"])).toEqual([{ line: 2, code: "taken" }]);
});

test("社員IDと氏名の不備には手入力と同じ具体的な理由を表示する", () => {
  for (const [employeeCode, name] of [["A　B", "氏名"], ["a  b", "氏名"], ["a\u200bb", "氏名"], ["", "名"],
    ["1", ""], ["1", "あ".repeat(101)]]) {
    const result = parse(csvHeader + "\n" + [employeeCode, name, "a@b.jp"].join(","));
    const checked = validateRegistration({ employeeCode, name, email: "a@b.jp" });
    if (checked.ok) throw new Error("検査対象が不正値になっていません");
    expect(result.issues.map(issue => csvMessages[issue.code])).toEqual(Object.values(checked.errors));
    expect(readCsvErrors({ code: "invalid_csv", issues: result.issues }, result.rows)).toEqual(result.issues);
  }
});
