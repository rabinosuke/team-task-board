import { hasLineBreak } from "@team-task-board/validation/visible-text";

// 起票と編集で共通の3項目。期限は時刻を持たない日付。
export const EDIT_FIELDS = ["title", "description", "dueDate"] as const;
export type EditField = (typeof EDIT_FIELDS)[number];

export type TicketContent = {
  title: string;
  description: string | null;
  dueDate: string | null;
};

export type TicketEdit = {
  expected: TicketContent;
  changes: TicketContent;
};

// 実際に存在する日付か確認する関数。
function isDate(value: string) {

  // YYYY-MM-DD形式になっているか確認する。
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
    value.startsWith("0000")
  ) {
    return false;
  }

  // 入力された文字列を日付に変換する。
  const date = new Date(value + "T00:00:00Z");

  // 2月30日など、存在しない日付を除外する。
  return (
    Number.isFinite(date.getTime()) &&
    date.toISOString().slice(0, 10) === value
  );
}

function isText(value: unknown): value is string {
  return typeof value === "string" && !value.includes("\0");
}

// 3項目をまとめて置き換える。項目の送り忘れを意図した削除として扱わない。
export function isContent(value: unknown): value is TicketContent {
  return !!value && typeof value === "object" && Object.keys(value).length === 3 &&
    "title" in value && isText(value.title) &&
    "description" in value && (value.description === null || isText(value.description)) &&
    "dueDate" in value && (value.dueDate === null || isText(value.dueDate));
}

// 詳細に不正な期限が届いたとき、日付入力欄が空欄になって上書きされるのを防ぐ。
export function isStoredDueDate(value: unknown): value is string | null {
  return value === null || (typeof value === "string" && isDate(value));
}

export function isTicketEdit(body: unknown): body is TicketEdit {
  return !!body && typeof body === "object" && Object.keys(body).length === 2 &&
    "expected" in body && isContent(body.expected) && isStoredDueDate(body.expected.dueDate) &&
    "changes" in body && isContent(body.changes);
}

// multipartでは改行がCRLFになる。JSON編集時も同じ基準で入力の上限を判定する。
export function contentBytes(title: string, description: string | null) {
  return new TextEncoder().encode(title.trim() + (description?.trim() ?? "").replace(/\r\n?|\n/g, "\r\n")).length;
}
export const MAX_CONTENT_BYTES = 1_000_000;
export const CONTENT_LIMIT_ERROR = "タイトルと説明の合計は1MBまでです。長い文章は添付資料にしてください。";

export function checkTicketContent(input: TicketContent, previous?: TicketContent) {
  // 既存の複数行タイトルは、変更前の値と完全に同じ場合だけそのまま保存する。
  const legacy = hasLineBreak(input.title);
  if (legacy && input.title !== previous?.title) {
    return { ok: false, field: "title", message: "タイトルは改行を含めずに入力してください。" } as const;
  }
  const title = legacy ? input.title : input.title.trim();
  const description = input.description?.trim() || null;
  const dueDate = input.dueDate?.trim() || null;
  if (!title.trim()) return { ok: false, field: "title", message: "タイトルを入力してください" } as const;
  // 導入前に作成した長文は、サイズを増やさず修正・短縮できる。
  const limit = previous ? Math.max(MAX_CONTENT_BYTES, contentBytes(previous.title, previous.description)) : MAX_CONTENT_BYTES;
  if (contentBytes(title, description) > limit) return { ok: false, field: "description", message: CONTENT_LIMIT_ERROR } as const;
  if (dueDate && !isDate(dueDate)) {
    return { ok: false, field: "dueDate", message: "正しい期限を入力してください。" } as const;
  }
  return { ok: true, value: { title, description, dueDate } } as const;
}
