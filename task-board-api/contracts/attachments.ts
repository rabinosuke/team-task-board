import { isUuid } from "@team-task-board/validation";

// 画面・起票API・DB定義で同じ制限を使う。1MBは100万バイト。
export const MAX_ATTACHMENTS = 5;
export const MAX_ATTACHMENT_MB = 10;
export const MAX_ATTACHMENT_BYTES = MAX_ATTACHMENT_MB * 1_000_000;

const formats = [
  { label: "PDF", extensions: [".pdf"], mediaType: "application/pdf" },
  { label: "PNG", extensions: [".png"], mediaType: "image/png" },
  { label: "JPEG", extensions: [".jpg", ".jpeg"], mediaType: "image/jpeg" },
  { label: "TXT", extensions: [".txt"], mediaType: "text/plain" },
] as const;

// ファイル選択欄のaccept属性と、入力欄の下に表示する案内。
export const ATTACHMENT_ACCEPT = formats.flatMap((format) => format.extensions).join(",");
export const ATTACHMENT_LABELS = formats.map((format) => format.label).join("・");
export const ATTACHMENT_COUNT_ERROR = `添付資料は${MAX_ATTACHMENTS}件までです。`;
export const ATTACHMENT_FORMAT_ERROR = `${ATTACHMENT_LABELS}形式のファイルを選んでください。`;

type Attachment = { file: File; mediaType: typeof formats[number]["mediaType"] };

// 詳細画面に公開する情報。ファイルの保存先は含めない。
export type TicketAttachment = {
  id: string;
  fileName: string;
  sizeBytes: number;
  uploaderName: string | null;
  canDelete: boolean;
  uploadedAt: string;
};

function isFileName(name: unknown): name is string {
  return typeof name === "string" && name.length > 0 && !/[\x00-\x1f/\\]/.test(name);
}

// 添付がない場合も、詳細APIは空の配列を返す。
export function isTicketAttachmentList(value: unknown): value is TicketAttachment[] {
  if (!Array.isArray(value) || value.length > MAX_ATTACHMENTS) return false;
  const ids = new Set<string>();
  for (const item of value) {
    if (
      !item || !isUuid(item.id) || ids.has(item.id.toLowerCase()) ||
      !isFileName(item.fileName) ||
      !Number.isInteger(item.sizeBytes) || item.sizeBytes < 0 || item.sizeBytes > MAX_ATTACHMENT_BYTES ||
      !(item.uploaderName === null || typeof item.uploaderName === "string") ||
      typeof item.uploadedAt !== "string" || !Number.isFinite(Date.parse(item.uploadedAt)) ||
      typeof item.canDelete !== "boolean" || "uploadedByEmployeeId" in item || "storageKey" in item
    ) return false;
    ids.add(item.id.toLowerCase());
  }
  return true;
}

// ファイル名から期待する形式を判定する。ファイル本体はAPIで別途確認する。
export function checkAttachments(files: File[]) {
  if (files.length > MAX_ATTACHMENTS) {
    return { ok: false, message: ATTACHMENT_COUNT_ERROR } as const;
  }

  const attachments: Attachment[] = [];
  for (const file of files) {
    if (!isFileName(file.name)) {
      return { ok: false, message: "添付資料のファイル名が正しくありません。" } as const;
    }
    if (file.size > MAX_ATTACHMENT_BYTES) {
      return { ok: false, message: `1ファイルは${MAX_ATTACHMENT_MB}MB以下にしてください。` } as const;
    }

    const name = file.name.toLowerCase();
    const format = formats.find(({ extensions }) => extensions.some((ext) => name.endsWith(ext)));
    if (!format) return { ok: false, message: ATTACHMENT_FORMAT_ERROR } as const;
    attachments.push({ file, mediaType: format.mediaType });
  }
  return { ok: true, attachments } as const;
}

// multipartのファイル名では引用符と文字列「%22」が同じ値になるため、明示した場合だけ復号する。
export function setAttachments(form: FormData, files: File[]) {
  form.delete("attachments");
  form.delete("fileNameEncoding");
  if (!files.length) return;
  form.set("fileNameEncoding", "uri-v1");
  for (const file of files) form.append("attachments", file, encodeURIComponent(file.name));
}
