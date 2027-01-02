import { checkTicketContent, type TicketContent } from "@team-task-board/board-contracts/tickets";
import { checkAttachments, setAttachments } from "@team-task-board/board-contracts/attachments";

// 保存時の検査と、編集中にアーカイブされたときの下書きに同じ入力を使う。
export function readEditContent(form: HTMLFormElement, initial: TicketContent): TicketContent {
  const data = new FormData(form);
  const title = String(data.get("title") ?? "");
  // 既存の複数行タイトルはtextareaの改行変換だけで編集扱いにしない。
  return {
    title: title === initial.title.replace(/\r\n?/g, "\n") ? initial.title : title,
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

  const content = checkTicketContent({ title: title.value, description: description.value, dueDate: null });
  title.setCustomValidity(!content.ok && content.field === "title" ? content.message : "");
  description.setCustomValidity(!content.ok && content.field === "description" ? content.message : "");

  // 選択されたファイルを配列に変換する。
  const files = Array.from(attachments.files ?? []);

  // APIと共通のルールで、添付件数・サイズ・ファイル名を検査する。
  const checked = checkAttachments(files);
  attachments.setCustomValidity(checked.ok ? "" : checked.message);

  // エラーがあれば該当欄に表示して処理を終了する。
  if (!form.reportValidity() || !content.ok) return;

  // 入力チェックを通過した項目を、送信用にまとめる。
  const formData = new FormData(form);
  // フォームを開いたときの表示と、保存時の起票方法が一致するかAPIで確認する。
  formData.set("expectedMode", mode);

  // タイトルの前後の空白を取り除く。
  formData.set("title", content.value.title);

  setAttachments(formData, files);
  return formData;
}
