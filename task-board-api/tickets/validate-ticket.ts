import { isUuid } from "@team-task-board/validation";
import type { TicketPermissions } from "../teams/get-ticket-permissions";

// 入力チェックが完了したチケット情報の型。
export type TicketInput = {
  title: string;
  description: string | null;
  dueOn: string | null;
  assigneeEmployeeId: string | null;
  attachments: {
    file: File;
    mediaType: string;
  }[];
};

// フォームの入力内容をチェックする。
export async function validateTicket(
  form: FormData,
  permissions: TicketPermissions,
) {

  // 入力エラーの結果を作成する共通関数。
  const invalid = (message: string) => ({
    ok: false,
    status: 400,
    message,
  } as const);

  // FormDataから文字列を取り出す共通関数。
  function readText(name: string) {
    const entries = form.getAll(name);

    // 項目が送信されていなければ空文字を返す。
    if (!entries.length) return "";

    const value = entries[0];

    // 同じ項目が複数ある場合や、
    // 文字列以外・NULL文字が含まれる場合は不正とする。
    if (
      entries.length !== 1 ||
      typeof value !== "string" ||
      value.includes("\0")
    ) {
      return null;
    }

    // 前後の空白を取り除いて返す。
    return value.trim();
  }

  // 1. フォームから各項目の入力値を取得する。
  const title = readText("title");
  const description = readText("description");
  const dueOn = readText("dueDate");
  const assigneeEmployeeId = readText("assigneeEmployeeId");

  // 2. タイトルの必須チェック。
  if (!title) {
    return invalid("タイトルを入力してください");
  }

  // 3. 説明の形式チェック。
  if (description === null) {
    return invalid("説明の形式が正しくありません。");
  }

  // 4. 期限のチェック。
  if (dueOn === null || (dueOn !== "" && !isDate(dueOn))) {
    return invalid("正しい期限を入力してください。");
  }

  // 5. 担当者IDの形式チェック。
  if (
    assigneeEmployeeId === null ||
    (assigneeEmployeeId && !isUuid(assigneeEmployeeId))
  ) {
    return invalid("担当者の指定が正しくありません。");
  }

  // 6. 担当者を指定する権限があるか確認する。
  if (assigneeEmployeeId && !permissions.canAssign) {
    return {
      ok: false,
      status: 403,
      message: "担当者を指定できません。",
    } as const;
  }

  // 7. 添付資料をすべて取得する。
  const files = form.getAll("attachments");

  // 添付件数をチェックする。
  if (files.length > 5) {
    return invalid("添付資料は5件までです。");
  }

  // チェックを通過した添付資料を入れる配列。
  const attachments: TicketInput["attachments"] = [];

  // 添付資料を1件ずつチェックする。
  for (const file of files) {

    // ファイル名とデータの形式を確認する。
    if (
      typeof file === "string" ||
      !file.name ||
      /[\x00-\x1f/\\]/.test(file.name)
    ) {
      return invalid("添付資料のファイル名が正しくありません。");
    }

    // ファイルサイズをチェックする。
    if (file.size > 10_000_000) {
      return invalid("1ファイルは10MB以下にしてください。");
    }

    // ファイルの種類を確認する。
    const mediaType = await detectMediaType(file);

    if (!mediaType) {
      return invalid("PDF・PNG・JPEG・TXT形式の資料を選んでください。");
    }

    // チェックを通過したファイルを配列に追加する。
    attachments.push({ file, mediaType });
  }

  // 8. DB登録に渡すデータをまとめる。
  const value: TicketInput = {
    title,
    description: description || null,
    dueOn: dueOn || null,
    assigneeEmployeeId: assigneeEmployeeId || null,
    attachments,
  };

  // 9. 入力チェック成功の結果を返す。
  return {
    ok: true,
    value,
  } as const;
}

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

// 添付ファイルの種類を確認する関数。
async function detectMediaType(file: File) {

  // ファイルの先頭8バイトを取得する。
  const head = Buffer.from(
    await file.slice(0, 8).arrayBuffer(),
  );

  // PDFファイルの確認。
  if (
    /\.pdf$/i.test(file.name) &&
    head.subarray(0, 5).equals(Buffer.from("%PDF-"))
  ) {
    return "application/pdf";
  }

  // PNGファイルの確認。
  if (
    /\.png$/i.test(file.name) &&
    head.toString("hex") === "89504e470d0a1a0a"
  ) {
    return "image/png";
  }

  // JPEGファイルの確認。
  if (
    /\.jpe?g$/i.test(file.name) &&
    head.subarray(0, 3).toString("hex") === "ffd8ff"
  ) {
    return "image/jpeg";
  }

  // テキストファイルの確認。
  if (/\.txt$/i.test(file.name)) {
    const bytes = await file.arrayBuffer();

    try {
      const text = new TextDecoder("utf-8", {
        fatal: true,
      }).decode(bytes);

      if (!text.includes("\0")) {
        return "text/plain";
      }
    } catch {
      return null;
    }
  }

  // 対応していないファイル形式。
  return null;
}