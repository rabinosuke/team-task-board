import { contentBytes, MAX_CONTENT_BYTES, CONTENT_LIMIT_ERROR, type TicketContent } from "@team-task-board/board-contracts/tickets";
import { checkAttachments, setAttachments } from "@team-task-board/board-contracts/attachments";

// 保存時の検査と、編集中にアーカイブされたときの下書きに同じ入力を使う。
export function readEditContent(form: HTMLFormElement): TicketContent {
  const data = new FormData(form);
  return {
    title: String(data.get("title") ?? ""),
    description: String(data.get("description") ?? ""),
    dueDate: String(data.get("dueDate") ?? ""),
  };
}

export function readTicketForm(form: HTMLFormElement, mode: "direct" | "request") {
  const title = form.elements.namedItem("title");
  const description = form.elements.namedItem("description");
  if (!(description instanceof HTMLTextAreaElement)) return;
  const attachments = form.elements.namedItem("attachments");

  // 取得した要素がinput要素であることを確認する。
  if (!(title instanceof HTMLInputElement)) return;
  if (!(attachments instanceof HTMLInputElement)) return;

  // 空欄と、スペースだけのタイトルをチェックする。
  title.setCustomValidity(
    title.value.trim() === "" ? "タイトルを入力してください" : "",
  );

  description.setCustomValidity(
    contentBytes(title.value, description.value) > MAX_CONTENT_BYTES ? CONTENT_LIMIT_ERROR : "",
  );

  // 選択されたファイルを配列に変換する。
  const files = Array.from(attachments.files ?? []);

  // APIと共通のルールで、添付件数・サイズ・ファイル名を検査する。
  const checked = checkAttachments(files);
  attachments.setCustomValidity(checked.ok ? "" : checked.message);

  // エラーがあれば該当欄に表示して処理を終了する。
  if (!form.reportValidity()) return;

  // 入力チェックを通過した項目を、送信用にまとめる。
  const formData = new FormData(form);
  // フォームを開いたときの表示と、保存時の起票方法が一致するかAPIで確認する。
  formData.set("expectedMode", mode);

  // タイトルの前後の空白を取り除く。
  formData.set("title", title.value.trim());

  setAttachments(formData, files);
  return formData;
}
