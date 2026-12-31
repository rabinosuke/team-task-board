import { isUuid } from "@team-task-board/validation";

export type RegistrationFields = { employeeCode: string; name: string; email: string };
export type EmployeeRegistration = RegistrationFields & { expectedViewerEmployeeId: string };
export type RegistrationErrors = Partial<Record<keyof RegistrationFields, string>>;

function line(value: unknown) {
  // JSONでは改行や単独のサロゲートも届く。DBやブラウザによる置換の前に拒否する。
  return typeof value === "string" && !/[\p{Cc}\p{Cs}\p{Zl}\p{Zp}]/u.test(value) ? value.trim() : "";
}

// 大小文字や全角・半角を変えず、結合濁点などの正準等価な表記だけをそろえる。
export function normalizeEmployeeCode(code: string) {
  return code.normalize("NFC");
}

// PostgreSQLの正規表現でも使えるよう、Default_Ignorable_Code_Point・Cf・点字空白を
// 共通の文字クラスにする。Unicodeの更新による範囲の差は契約テストで検出する。
export const invisibleEmployeeCharacterPattern =
  "[\u00ad\u034f\u0600-\u0605\u061c\u06dd\u070f\u0890-\u0891\u08e2\u115f-\u1160" +
  "\u17b4-\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u2800\u3164" +
  "\ufe00-\ufe0f\ufeff\uffa0\ufff0-\ufffb\u{110bd}\u{110cd}\u{13430}-\u{1343f}" +
  "\u{1bca0}-\u{1bca3}\u{1d173}-\u{1d17a}\u{e0000}-\u{e0fff}]";
const invisibleEmployeeCharacter = new RegExp(invisibleEmployeeCharacterPattern, "u");

// 見えない文字を削除して別のIDに変換しない。
export function hasInvisibleCodeCharacter(value: string) {
  return invisibleEmployeeCharacter.test(value);
}

// 氏名の異体字セレクタや結合文字は、表示可能な文字と一緒なら保持する。
export function hasVisibleText(value: string) {
  return /[^\p{White_Space}\p{Default_Ignorable_Code_Point}\p{C}\p{M}\u2800]/u.test(value);
}

export function validEmail(email: string) {
  const [local, domain, extra] = email.split("@");
  if (email.length > 254 || !local || local.length > 64 || !domain || extra !== undefined) return false;
  if (!local.split(".").every(part => /^[a-zA-Z0-9!#$%&'*+/=?^_`{|}~-]+$/.test(part))) return false;
  const labels = domain.split(".");
  return labels.length >= 2 && labels.every(label => /^[a-zA-Z0-9](?:[a-zA-Z0-9-]{0,61}[a-zA-Z0-9])?$/.test(label));
}

// 手入力では項目別の文言、CSVでは行番号と理由コードを使う。入力値は理由に含めない。
export const registrationMessages = {
  employeeCode: "社員IDを64文字以内の1行で入力してください。",
  invisibleCode: "社員IDに表示されない文字は使えません。",
  codeSpace: "社員IDの途中の空白は半角スペース1個にしてください。",
  name: "氏名に表示できる文字を入力してください。",
  nameLength: "氏名は100文字以内で入力してください。",
  email: "メールアドレスを正しい形式で入力してください。",
};

export function validateRegistration(fields: Record<keyof RegistrationFields, unknown>) {
  const employeeCode = normalizeEmployeeCode(line(fields.employeeCode));
  const name = line(fields.name);
  const email = line(fields.email);
  const errors: RegistrationErrors = {};
  const reasons: (keyof typeof registrationMessages)[] = [];
  function reject(field: keyof RegistrationFields, code: keyof typeof registrationMessages) {
    errors[field] = registrationMessages[code];
    reasons.push(code);
  }
  if (!employeeCode || Array.from(employeeCode).length > 64) reject("employeeCode", "employeeCode");
  else if (!hasVisibleText(employeeCode) || (typeof fields.employeeCode === "string" && hasInvisibleCodeCharacter(fields.employeeCode))) {
    reject("employeeCode", "invisibleCode");
  } else if (/ {2}|[^\S ]/u.test(employeeCode)) {
    reject("employeeCode", "codeSpace");
  }
  if (!hasVisibleText(name)) reject("name", "name");
  else if (Array.from(name).length > 100) reject("name", "nameLength");
  if (!validEmail(email)) reject("email", "email");
  if (reasons.length) return { ok: false, errors, reasons } as const;
  return { ok: true, fields: { employeeCode, name, email } } as const;
}

export function parseEmployeeRegistration(body: unknown): EmployeeRegistration | null {
  if (!body || typeof body !== "object" || Array.isArray(body) || Object.keys(body).length !== 4 ||
      !("expectedViewerEmployeeId" in body) || !isUuid(body.expectedViewerEmployeeId) ||
      !("employeeCode" in body) || !("name" in body) || !("email" in body)) return null;
  const checked = validateRegistration(body);
  return checked.ok ? { ...checked.fields, expectedViewerEmployeeId: body.expectedViewerEmployeeId.toLowerCase() } : null;
}
