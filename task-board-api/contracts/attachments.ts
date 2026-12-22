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

// ファイル名から期待する形式を判定する。ファイル本体はAPIで別途確認する。
export function checkAttachments(files: File[]) {
  if (files.length > MAX_ATTACHMENTS) {
    return { ok: false, message: ATTACHMENT_COUNT_ERROR } as const;
  }

  const attachments: Attachment[] = [];
  for (const file of files) {
    if (!file.name || /[\x00-\x1f/\\]/.test(file.name)) {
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
