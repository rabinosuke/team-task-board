import { isUuid } from "@team-task-board/validation";
import { checkTicketContent, type TicketPermissions } from "@team-task-board/board-contracts/tickets";
import { validateAttachments } from "./validate-attachments";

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

    // タイトルの先頭・末尾の改行も共通検査へ渡す。
    return name === "title" ? value : value.trim();
  }

  // 1. フォームから各項目の入力値を取得する。
  const title = readText("title");
  const description = readText("description");
  const dueOn = readText("dueDate");
  const assigneeEmployeeId = readText("assigneeEmployeeId");

  // 2〜4. タイトル・説明・期限は編集時と同じ条件で検査する。
  if (title === null) return invalid("タイトルを入力してください");
  if (description === null) return invalid("説明の形式が正しくありません。");
  if (dueOn === null) return invalid("正しい期限を入力してください。");
  const checked = checkTicketContent({ title, description, dueDate: dueOn });
  if (!checked.ok) return invalid(checked.message);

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

  // 7. 添付資料の形式・内容を確認する。
  const result = await validateAttachments(form);
  if (!result.ok) return result;

  // 8. DB登録に渡すデータをまとめる。
  const value: TicketInput = {
    title: checked.value.title,
    description: checked.value.description,
    dueOn: checked.value.dueDate,
    assigneeEmployeeId: assigneeEmployeeId || null,
    attachments: result.attachments,
  };

  // 9. 入力チェック成功の結果を返す。
  return {
    ok: true,
    value,
  } as const;
}
