// GETと更新応答で同じ発行日時を文字列のまま照合できるよう、UTCの標準表記に限定する。
export function isIsoDateTime(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value;
}
