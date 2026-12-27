// ブラウザ側でボタン操作やパネルの開閉を扱えるようにする。
"use client";
// HTMLのdialog要素をJavaScriptから操作するために使う。
import { useId, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { sendCreateTicketRequest } from "./ticket-api";
import { matchesAssignee, type AssigneeFilter } from "./board-view";

import {
  ATTACHMENT_ACCEPT,
  ATTACHMENT_LABELS,
  MAX_ATTACHMENT_MB,
  MAX_ATTACHMENTS,
  checkAttachments,
} from "@team-task-board/board-contracts/attachments";

// 担当者候補の型を読み込む。
import type { AssigneeOption, TicketPermissions } from "@team-task-board/board-contracts/tickets";

// ボード画面から受け取る情報の型。
type TicketFormProps = {

  // 起票するチームのID。
  teamId: string;

  // 起票不可の場合は、呼び出し元でフォーム自体を表示しない。
  mode: Exclude<TicketPermissions["mode"], "forbidden">;

  // 担当者を指定できるか。
  canAssign: boolean;

  // 同じチームの担当者候補。
  assigneeOptions: AssigneeOption[];

  // 起票したカードが現在の絞り込みに含まれるかを判定する。
  viewerEmployeeId: string;
  filter: AssigneeFilter;
};

// チケットの新規起票に使用する画面部品。
export default function TicketForm({
  teamId,
  mode,
  canAssign,
  assigneeOptions,
  viewerEmployeeId,
  filter,
}: TicketFormProps) {
  // 別チームのフォームが非表示で残っていても、ラベルと入力欄のIDを重複させない。
  const formId = useId();
  // 起票パネルのHTML要素を参照するための変数。
  // 画面にパネルが作られるまではnullにしておく。
  const panelRef = useRef<HTMLDialogElement>(null);
  // ボードの表示を更新するために使う。
  const router = useRouter();
  // APIへの送信中かどうかを管理する。
  const [isSubmitting, setIsSubmitting] = useState(false);
  // エラーメッセージを管理する。
  const [errorMessage, setErrorMessage] = useState("");
  // 成功メッセージはパネルを閉じた後もボード上に表示する。
  const [notice, setNotice] = useState<
    { pending: true } | { pending: false; assigneeEmployeeId: string | null } | null
  >(null);
  const isRequest = mode === "request";

  return (
    <>
      {/* ボード上に表示する新規起票ボタン */}
      <button
        type="button"
        onClick={() => {
          setNotice(null);
          setErrorMessage("");
          panelRef.current?.showModal();
        }}
        className="cursor-pointer rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800"
      >
        {isRequest ? "＋ 新規起票（承認が必要）" : "＋ 新規起票"}
      </button>
      <p role="status" className="mt-1 max-w-xs text-sm empty:hidden">
        {notice?.pending && "起票を申請しました。承認待ちです。"}
        {notice && !notice.pending && (
          matchesAssignee(notice.assigneeEmployeeId, filter, viewerEmployeeId)
            ? "起票しました。"
            : "起票しました。現在の絞り込みの対象外です。「すべて」で確認できます。"
        )}
      </p>

      {/* 右側に開くパネル。refでこのdialogとpanelRefを紐付ける。 */}
      <dialog
        ref={panelRef}
        aria-labelledby={`${formId}-form-title`}
        onCancel={(event) => {
          // 送信中にEscapeで閉じて結果を見失わないようにする。
          if (isSubmitting) event.preventDefault();
        }}
        className="m-0 ml-auto h-dvh max-h-none w-full max-w-md p-6 backdrop:bg-black/40"
      >
        {/* 左に見出し、右に閉じるボタンを並べる。 */}
        <div className="flex items-center justify-between">
          <h2 id={`${formId}-form-title`} className="text-xl font-bold">
            {isRequest ? "起票申請" : "新規起票"}
          </h2>

          <button
            type="button"
            aria-label="起票パネルを閉じる"
            disabled={isSubmitting}
            onClick={() => {
              // 開いたときと同じパネルを閉じる。
              panelRef.current?.close();
            }}
            className="size-11 rounded text-2xl hover:bg-gray-500/15"
          >
            ×
          </button>
        </div>

        {isRequest && (
          <p className="mt-4 text-sm">申請が承認されると、ボードの「未着手」に追加されます。</p>
        )}

        {/* チケットの起票に必要な入力欄をまとめるフォーム */}
        <form
          method="post"
          encType="multipart/form-data"
          noValidate
          onInput={(event) => {
            setErrorMessage("");
            // 入力し直した欄のエラーを消す。
            if (event.target instanceof HTMLInputElement) {
              event.target.setCustomValidity("");
            }
          }}
          onSubmit={async (event) => {
            // 自動送信を止め、フォーム内の入力欄を取得する。
            event.preventDefault();
            const form = event.currentTarget;
            const title = form.elements.namedItem("title");
            const attachments = form.elements.namedItem("attachments");

            // 取得した要素がinput要素であることを確認する。
            if (!(title instanceof HTMLInputElement)) return;
            if (!(attachments instanceof HTMLInputElement)) return;

            // 空欄と、スペースだけのタイトルをチェックする。
            title.setCustomValidity(
              title.value.trim() === "" ? "タイトルを入力してください" : "",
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

            // ファイルを選んでいなければ、空の添付項目を取り除く。
            if (files.length === 0) {
              formData.delete("attachments");
            }

            // 送信中は再送を防ぎ、前回のエラーを消す。
            if (isSubmitting) return;
            setIsSubmitting(true);
            setErrorMessage("");

            try {
              // チームIDと入力内容を渡し、APIの応答を待つ。
              const response = await sendCreateTicketRequest(
                teamId,
                formData,
              );

              // APIがエラーを返した場合は処理を終了する。
              if (!response.ok) {
                setErrorMessage(response.message);
                if (response.status === 401) router.replace("/login");
                return;
              }

              // 成功したら入力内容を初期化する。
              form.reset();

              // 起票パネルを閉じる。
              panelRef.current?.close();

              // 起票後も絞り込みは変えず、表示されないときはその理由を案内する。
              const assignee = formData.get("assigneeEmployeeId");
              setNotice(response.ticket.approvalStatus === "pending"
                ? { pending: true }
                : { pending: false, assigneeEmployeeId: typeof assignee === "string" && assignee ? assignee : null });

              // ボードの表示を更新する。
              router.refresh();

            } catch {
              // 通信失敗や応答形式の不備で、保存済みか判断できない場合。
              setErrorMessage("送信結果を確認できませんでした。再送する前に起票結果を確認してください。");

            } finally {
              // 成功・失敗に関係なく送信中の状態を解除する。
              setIsSubmitting(false);
            }
          }}
        >
          {/* 送信中は入力欄とボタンをまとめて無効にする。 */}
          <fieldset disabled={isSubmitting} className="min-w-0">
            {/* チケットのタイトル入力欄 */}
            <div className="mt-6">
              {/* ラベルと入力欄を紐付ける */}
              <label htmlFor={`${formId}-title`}>タイトル（必須）</label>

              {/* requiredで入力を必須にする */}
              <input
                id={`${formId}-title`}
                name="title"
                type="text"
                required
                className="mt-2 block w-full rounded border px-3 py-2"
              />
            </div>

            {/* チケットの説明入力欄 */}
            <div className="mt-6">
              <label htmlFor={`${formId}-description`}>説明</label>

              {/* 複数行の文章を入力できる。初期表示は5行。 */}
              <textarea
                id={`${formId}-description`}
                name="description"
                rows={5}
                className="mt-2 block w-full resize-y rounded border px-3 py-2"
              />
            </div>

            {/* チケットの期限入力欄 */}
            <div className="mt-6">
              <label htmlFor={`${formId}-due-date`}>期限</label>

              {/* カレンダーから日付を選択できる。 */}
              <input
                id={`${formId}-due-date`}
                name="dueDate"
                type="date"
                className="mt-2 block w-full rounded border px-3 py-2"
              />
            </div>

            {/* チケットの添付資料入力欄 */}
            <div className="mt-6">
              <label htmlFor={`${formId}-attachments`}>添付資料</label>

              {/* 複数ファイルを選択できる。送信前にもサイズと拡張子を確認する。 */}
              <input
                id={`${formId}-attachments`}
                name="attachments"
                type="file"
                multiple
                accept={ATTACHMENT_ACCEPT}
                aria-describedby={`${formId}-attachments-help`}
                className="mt-2 block w-full rounded border px-3 py-2 file:mr-3 file:rounded file:bg-gray-500/15 file:px-3 file:py-1"
              />

              <p
                id={`${formId}-attachments-help`}
                className="mt-2 text-sm text-gray-500"
              >
                {ATTACHMENT_LABELS}（1ファイル{MAX_ATTACHMENT_MB}MB、最大{MAX_ATTACHMENTS}件）
              </p>
            </div>

            {/* 直接起票と割り振りができる人だけに表示する。 */}
            {!isRequest && canAssign && (
              <div className="mt-6">
                <label htmlFor={`${formId}-assignee`}>担当者（任意）</label>

                {/* 担当者を1人選択するプルダウン。 */}
                <select
                  id={`${formId}-assignee`}
                  name="assigneeEmployeeId"
                  defaultValue=""
                  className="mt-2 block w-full rounded border px-3 py-2"
                >
                  {/* 初期状態は未割当とする。 */}
                  <option value="">未割当</option>

                  {/* 担当者候補を1人ずつ選択肢に変換する。 */}
                  {assigneeOptions.map((member) => (
                    <option
                      key={member.employeeId}
                      value={member.employeeId}
                    >
                      {member.fullName}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* キャンセルボタンと起票ボタンを右寄せで横に並べる。 */}
            <div className="mt-8 flex justify-end gap-3">
              {/* キャンセルボタン */}
              <button
                type="button"
                onClick={() => {
                  // 起票せずにパネルを閉じる。
                  panelRef.current?.close();
                }}
                className="rounded border px-4 py-2 hover:bg-gray-500/15"
              >
                キャンセル
              </button>

              {/* 起票ボタン */}
              <button
                type="submit"
                className="rounded bg-blue-600 px-4 py-2 font-medium text-white hover:bg-blue-700"
              >
                {isSubmitting ? "送信中…" : isRequest ? "起票を申請する" : "起票"}
              </button>
            </div>
          </fieldset>

          {/* 起票に失敗した場合のエラーメッセージ */}
          <p role="alert" className="text-red-600 dark:text-red-400">
            {errorMessage}
          </p>
        </form>
      </dialog>
    </>
  );
}
