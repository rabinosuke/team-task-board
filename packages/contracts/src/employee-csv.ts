import { normalizeEmployeeCode, registrationMessages, validateRegistration, type RegistrationFields } from "./employee-registration.ts";

export const csvByteLimit = 1024 * 1024;
export const csvRowLimit = 1000;
const columns = ["社員ID", "氏名", "メールアドレス"];
export const csvHeader = columns.join(",");
export const csvMessages = {
  size: "ファイルを1 MiB以下にしてください。",
  limit: "一度に登録できるのは1,000人までです。",
  encoding: "UTF-8またはShift_JISで保存してください。",
  header: "先頭行に「社員ID」「氏名」「メールアドレス」を各1列指定してください。",
  empty: "ヘッダーの下に社員の情報を入力してください。",
  columns: "空行を除き、3列で入力してください。",
  syntax: "引用符の位置または閉じ方を確認してください。",
  repeated: "ファイル内で社員IDが重複しています。",
  taken: "この社員IDは自社で登録済みです。",
  ...registrationMessages,
};

export type CsvRow = { line: number; fields: RegistrationFields };
export type CsvIssue = { line: number; code: keyof typeof csvMessages };
export type CsvPreview = { rows: CsvRow[]; issues: CsvIssue[] };

// 正常時は一度に復号する。破損時だけ物理行を調べ、直前までの行を検査に残す。
// UTF-8・Shift_JISともに CR / LF はマルチバイト文字の一部にはならない。
function decode(bytes: Uint8Array) {
  const headerEnd = bytes.findIndex(byte => byte === 10 || byte === 13);
  const header = bytes.subarray(0, headerEnd < 0 ? bytes.length : headerEnd);
  let encoding = "utf-8";
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(header);
  } catch {
    if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf) return { text: "", invalidLine: 1 };
    encoding = "shift_jis";
  }
  const decoder = new TextDecoder(encoding, { fatal: true });
  try {
    return { text: decoder.decode(bytes), invalidLine: null };
  } catch {
    let line = 1;
    let start = 0;
    for (let i = 0; i <= bytes.length; i++) {
      if (i < bytes.length && bytes[i] !== 10 && bytes[i] !== 13) continue;
      try {
        decoder.decode(bytes.subarray(start, i));
      } catch {
        return { text: decoder.decode(bytes.subarray(0, start)), invalidLine: line };
      }
      if (bytes[i] === 13 && bytes[i + 1] === 10) i++;
      line++;
      start = i + 1;
    }
    return { text: "", invalidLine: 1 };
  }
}

// 引用中の改行も数え、次の社員に実際の開始行を割り当てる。余分な列は保持しない。
function* records(text: string, truncated: boolean) {
  let line = 1;
  let start = 1;
  let cells: string[] = [];
  let value = "";
  let quoted = false;
  let closed = false;
  for (let i = 0; i <= text.length; i++) {
    const char = text[i];
    const newline = char === "\r" || char === "\n";
    if (newline) {
      if (char === "\r" && text[i + 1] === "\n") i++;
      line++;
    }
    if (quoted) {
      if (char === undefined) {
        // 復号できなかった部分に閉じ引用符があるかは判定できない。
        if (!truncated) yield { line: start, cells: null };
        return;
      }
      if (char !== '"') value += newline ? "\n" : char;
      else if (text[i + 1] === '"') { value += '"'; i++; }
      else { quoted = false; closed = true; }
    } else if (char === "," || newline || char === undefined) {
      if (cells.length <= columns.length) cells.push(value);
      if (char !== ",") {
        yield { line: start, cells };
        if (i >= text.length - 1) return;
        cells = [];
        start = line;
      }
      value = "";
      closed = false;
    } else if (closed || (char === '"' && value)) {
      yield { line: start, cells: null };
      return;
    } else if (char === '"') quoted = true;
    else value += char;
  }
}

export function parseEmployeeCsv(bytes: Uint8Array): CsvPreview {
  const rows: CsvRow[] = [];
  const issues: CsvIssue[] = [];
  const fail = (code: CsvIssue["code"], line = 1) => ({ rows, issues: [...issues, { line, code }] });
  if (bytes.byteLength > csvByteLimit) return fail("size");
  const { text, invalidLine } = decode(bytes);
  if (invalidLine === 1) return fail("encoding");
  const counts = new Map<string, number>();
  let indexes: number[] = [];
  let count = 0;
  for (const { line, cells } of records(text, invalidLine !== null)) {
    // 読める範囲を確定してから共通の重複判定に進む。
    if (!cells) {
      issues.push({ line, code: "syntax" });
      break;
    }
    if (line === 1) {
      indexes = columns.map(label => cells.indexOf(label));
      if (cells.length !== columns.length || indexes.includes(-1)) return fail("header");
      continue;
    }
    if (++count > csvRowLimit) {
      issues.push({ line, code: "limit" });
      break;
    }
    if (cells.length !== columns.length) {
      issues.push({ line, code: "columns" });
      continue;
    }
    const [employeeCode, name, email] = indexes.map(index => cells[index]);
    const checked = validateRegistration({ employeeCode, name, email });
    // IDが不正なら、原因になったタブや不可視文字を表示前に消さない。
    const fields = checked.ok ? checked.fields : {
      employeeCode: checked.errors.employeeCode ? employeeCode : normalizeEmployeeCode(employeeCode.trim()),
      name, email,
    };
    rows.push({ line, fields });
    if (!checked.ok) {
      for (const code of checked.reasons) issues.push({ line, code });
    }
    if (checked.ok || !checked.errors.employeeCode) {
      counts.set(fields.employeeCode, (counts.get(fields.employeeCode) ?? 0) + 1);
    }
  }
  if (invalidLine !== null) issues.push({ line: invalidLine, code: "encoding" });
  if (!count && !issues.length) return fail("empty", 2);
  for (const { line, fields } of rows) {
    if ((counts.get(fields.employeeCode) ?? 0) > 1) issues.push({ line, code: "repeated" });
  }
  return { rows, issues };
}

export function registeredCodeIssues(rows: CsvRow[], codes: string[]): CsvIssue[] {
  const taken = new Set(codes.map(normalizeEmployeeCode));
  return rows.filter(row => taken.has(row.fields.employeeCode)).map(({ line }) => ({ line, code: "taken" }));
}

// 画面とAPIの更新時期がずれても、送信した行に対応する既知の不備だけを表示する。
export function readCsvErrors(value: unknown, rows: CsvRow[]): CsvIssue[] | null {
  if (!value || typeof value !== "object" || !("code" in value) || value.code !== "invalid_csv" ||
      !("issues" in value) || !Array.isArray(value.issues) || !value.issues.length) return null;
  const available = new Set(rows.map(row => row.line));
  const seen = new Set<string>();
  const issues: CsvIssue[] = [];
  for (const issue of value.issues) {
    if (!issue || typeof issue !== "object") return null;
    const { line, code } = issue;
    if (typeof line !== "number" || typeof code !== "string" || !Object.hasOwn(csvMessages, code) ||
        code === "taken" || code === "size" || seen.has(line + ":" + code)) return null;
    if (line === 1) {
      if (code !== "header" && code !== "encoding" && code !== "syntax") return null;
    } else if (code === "header" || !available.has(line)) return null;
    seen.add(line + ":" + code);
    issues.push({ line, code: code as CsvIssue["code"] });
  }
  return issues;
}

export function readCsvConflicts(value: unknown, rows: CsvRow[]): CsvIssue[] | null {
  if (!Array.isArray(value) || !value.length || value.length > rows.length) return null;
  const available = new Set(rows.map(row => row.line));
  const issues: CsvIssue[] = [];
  for (const line of value) {
    if (typeof line !== "number" || !available.delete(line)) return null;
    issues.push({ line, code: "taken" });
  }
  return issues;
}
