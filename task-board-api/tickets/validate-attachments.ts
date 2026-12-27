import {
  ATTACHMENT_FORMAT_ERROR,
  checkAttachments,
} from "@team-task-board/board-contracts/attachments";

// 起票時と追加時はファイル名・サイズ・形式・内容を同じ条件で確認する。
export async function validateAttachments(form: FormData) {
  function invalid(message: string) {
    return { ok: false, status: 400, message } as const;
  }

  const files = form.getAll("attachments");

  if (!files.every((entry) => typeof entry !== "string")) {
    return invalid("添付資料をファイルで送信してください。");
  }

  // 画面の検査を通らない送信にも、同じ上限と形式を適用する。
  const result = checkAttachments(files);
  if (!result.ok) return invalid(result.message);

  // 拡張子が合っていても、ファイル本体が異なる場合は保存しない。
  for (const { file, mediaType } of result.attachments) {
    if (!(await matchesContent(file, mediaType))) {
      return invalid(ATTACHMENT_FORMAT_ERROR);
    }
  }

  return { ok: true, attachments: result.attachments } as const;
}

// TXTはUTF-8として読めること、画像とPDFは先頭の識別情報を確認する。
async function matchesContent(file: File, mediaType: string) {
  if (mediaType === "text/plain") {
    const bytes = await file.arrayBuffer();
    try {
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      return !text.includes("\0");
    } catch {
      return false;
    }
  }

  const head = Buffer.from(await file.slice(0, 8).arrayBuffer());
  switch (mediaType) {
    case "application/pdf":
      return head.subarray(0, 5).equals(Buffer.from("%PDF-"));
    case "image/png":
      return head.toString("hex") === "89504e470d0a1a0a";
    case "image/jpeg":
      return head.subarray(0, 3).toString("hex") === "ffd8ff";
    default:
      return false;
  }
}
