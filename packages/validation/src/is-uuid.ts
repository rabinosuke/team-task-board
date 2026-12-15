// 内部IDの表記（16進数を8-4-4-4-12桁で区切る）だけを確認する。
// ログイン画面で入力する会社ID・社員IDはコードなので、この対象に含めない。
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value);
}
