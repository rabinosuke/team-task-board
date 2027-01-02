// ブラウザ側でボタン操作やパネルの開閉を扱えるようにする。
"use client";
import { preventRepeatedClick, preventRepeatedEnter } from "@/app/prevent-repeated-action";
import { useLayoutEffect, useId, useRef, useState, type FormEvent } from "react";
import { useTeamDialog } from "@/app/use-team-dialog";
import { useRouter } from "next/navigation";
import { previousActionEnded, useTeamAccess } from "@/app/teams/team-access";
import { readTicketForm } from "./read-ticket-form";
import AssigneeOptions from "./assignee-options";
import TicketContentFields from "./ticket-content-fields";
import { sendCreateTicketRequest } from "./ticket-api";
import { matchesAssignee, type AssigneeFilter } from "./board-view";

import {
  ATTACHMENT_ACCEPT,
  ATTACHMENT_LABELS,
  MAX_ATTACHMENT_MB,
  MAX_ATTACHMENTS,
} from "@team-task-board/board-contracts/attachments";

// 担当者候補の型を読み込む。
import type { AssigneeOption, TicketPermissions } from "@team-task-board/board-contracts/tickets";

// ボード画面から受け取る情報の型。
type TicketFormProps = {

  // 起票するチームのID。
  teamId: string;

  // 起票できなくなった場合でも、同じ本人には結果の確認先を残す。
  mode: TicketPermissions["mode"];

  // 担当者を指定できるか。
  canAssign: boolean;

  // 同じチームの担当者候補。
  assigneeOptions: AssigneeOption[];

  // 起票したカードが現在の絞り込みに含まれるかを判定する。
  viewerEmployeeId: string;
  filter: AssigneeFilter;
  noticeKey: string;
  setFilter: (filter: AssigneeFilter) => void;
};

function resetInputs(form: HTMLFormElement | null) {
  if (!form) return;
  form.reset();
  for (const input of form.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>("input, textarea")) {
    input.setCustomValidity("");
  }
}

// チケットの新規起票に使用する画面部品。
export default function TicketForm({
  teamId,
  mode,
  canAssign,
  assigneeOptions,
  viewerEmployeeId,
  filter,
  noticeKey,
  setFilter,
}: TicketFormProps) {
  // 別チームのフォームが非表示で残っていても、ラベルと入力欄のIDを重複させない。
  const formId = useId();
  const [open, setOpen] = useState(false);
  const panelRef = useTeamDialog(open && mode !== "forbidden");
  // ボードの表示を更新するために使う。
  const router = useRouter();
  const { reload, checkpoint, observeList } = useTeamAccess();
  // APIへの送信中かどうかを管理する。
  const [isSubmitting, setIsSubmitting] = useState(false);
  // エラーメッセージを管理する。
  const [errorMessage, setErrorMessage] = useState("");
  // 成功メッセージはパネルを閉じた後もボード上に表示する。
  const [notice, setNotice] = useState<
    "direct" | "request" | { pending: true; replayed: boolean } |
    { pending: false; id: string; replayed: boolean; assigneeEmployeeId: string | null } | null
  >(null);
  // 手動で表示を切り替えたときは以前の案内だけ消し、送信中の処理は残す。
  const [previousKey, setPreviousKey] = useState(noticeKey);
  if (previousKey !== noticeKey) {
    setPreviousKey(noticeKey);
    setNotice(null);
  }
  const isRequest = mode === "request";
  const formRef = useRef<HTMLFormElement>(null);
  const refreshAfterClose = useRef<"none" | "update" | "direct" | "request">("none");
  const operationId = useRef<string | null>(null);

  // Next.js が画面を隠して保持した場合も、フォームと進行中の応答を次の表示に持ち込まない。
  const generation = useRef(0);
  useLayoutEffect(() => {
    const form = formRef.current;
    const atOpen = generation.current;
    return () => {
      generation.current = atOpen + 1;
      operationId.current = null;
      refreshAfterClose.current = "none";
      setOpen(false);
      resetInputs(form);
      setIsSubmitting(false);
      setErrorMessage("");
      setNotice(null);
    };
  }, []);

  // フォームの表示権限と、送信時点の操作の確認先は別に扱う。
  useLayoutEffect(() => observeList?.(data => {
    if (!("columns" in data) || data.team.viewerEmployeeId !== viewerEmployeeId) return;
    setNotice(previous => {
      if (!previous || typeof previous === "string" || previous.pending || previous.replayed) return previous;
      const card = data.columns.flatMap(column => column.tickets).find(item => item.id === previous.id);
      return card && card.assigneeEmployeeId === previous.assigneeEmployeeId ? previous : null;
    });
    if (data.team.ticketPermissions.mode !== "forbidden") return;
    const check = refreshAfterClose.current;
    if (check === "direct" || check === "request") {
      setNotice(check);
      if (check === "direct") setFilter("all");
    }
    refreshAfterClose.current = "none";
    operationId.current = null;
    resetInputs(formRef.current);
    setOpen(false);
    setErrorMessage("");
  }), [observeList, setFilter, viewerEmployeeId]);

  // キャンセル・×・Esc・保存成功で同じ初期化を行う。失敗時は入力と操作IDを残す。
  function closeForm() {
    resetInputs(formRef.current);
    operationId.current = null;
    setErrorMessage("");
    setOpen(false);
    // 閉じても確定済みの登録は取り消されない。再送せず一覧で確認する。
    const check = refreshAfterClose.current;
    if (check === "direct" || check === "request") {
      if (check === "direct") setFilter("all");
      setNotice(check);
    }
    if (refreshAfterClose.current !== "none") void reload();
    refreshAfterClose.current = "none";
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    // 自動送信を止め、フォーム内の入力欄を取得する。
    event.preventDefault();
    if (mode === "forbidden" || isSubmitting || !panelRef.current?.open) return;
    const form = event.currentTarget;
    const formData = readTicketForm(form, mode);
    if (!formData) return;

    // 同じパネルの再送は同じ操作として扱う。
    const current = generation.current;
    const sameLogin = checkpoint();
    function unknownResult() {
      // 再許可後には閉じたフォームも存在する。元の操作IDが破棄済みなら今すぐ案内する。
      if (refreshAfterClose.current === "none" || refreshAfterClose.current === "update") {
        refreshAfterClose.current = isRequest ? "request" : "direct";
      }
      if (!operationId.current) closeForm();
    }
    setIsSubmitting(true);
    setErrorMessage("");

    try {
      // チームIDと入力内容を渡し、APIの応答を待つ。
      operationId.current ??= crypto.randomUUID();
      const response = await sendCreateTicketRequest(teamId, formData, operationId.current);

      if (generation.current !== current) return;
      // APIがエラーを返した場合は処理を終了する。
      if (!response.ok) {
        if ((response.status === 401 || response.status === 403) && !sameLogin()) {
          setErrorMessage(previousActionEnded);
          return;
        }
        if (response.status >= 500) unknownResult();
        else if ([403, 404, 409].includes(response.status) && refreshAfterClose.current === "none") {
          refreshAfterClose.current = "update";
        }
        setErrorMessage(response.message);
        if (response.status === 401) router.replace("/login");
        return;
      }

      refreshAfterClose.current = "none";
      closeForm();

      // 起票後も絞り込みは変えず、表示されないときはその理由を案内する。
      const assignee = formData.get("assigneeEmployeeId");
      setNotice(response.ticket.approvalStatus === "pending"
        ? { pending: true, replayed: response.replayed }
        : { pending: false, id: response.ticket.id, replayed: response.replayed, assigneeEmployeeId: typeof assignee === "string" && assignee ? assignee : null });

      // ボードの表示を更新する。
      void reload("saved");

    } catch {
      if (generation.current !== current) return;
      // 通信失敗や応答形式の不備で、保存済みか判断できない場合。
      unknownResult();
      setErrorMessage("送信結果が不明です。同じ内容で再送できます。閉じると入力は破棄されます。");

    } finally {
      // 成功・失敗に関係なく送信中の状態を解除する。
      if (generation.current === current) setIsSubmitting(false);
    }
  }

  const resultNotice = (
      <p role="status" className="mt-1 max-w-xs text-sm empty:hidden">
        {typeof notice === "string" && (notice === "request"
          ? "申請結果が不明です。再申請する前に「起票申請」で自分の申請を確認してください。"
          : "起票結果が不明です。処理中の可能性があります。再起票する前にボードを確認してください。")}
        {notice && typeof notice === "object" && notice.pending && (notice.replayed
          ? "起票を申請しました。受付済みのため、現在の状態は「起票申請」で確認してください。"
          : "起票を申請しました。承認待ちです。")}
        {notice && typeof notice === "object" && !notice.pending && notice.replayed && "受付済みの起票です。最新のボードを確認してください。"}
        {notice && typeof notice === "object" && !notice.pending && !notice.replayed && (
          matchesAssignee(notice.assigneeEmployeeId, filter, viewerEmployeeId)
            ? "起票しました。"
            : "起票しました。現在の絞り込みの対象外です。「すべて」で確認できます。"
        )}
      </p>
  );
  if (mode === "forbidden") return resultNotice;

  return (
    <>
      {/* ボード上に表示する新規起票ボタン */}
      <button
        type="button"
        disabled={isSubmitting}
        onClick={() => {
          setNotice(null);
          setErrorMessage("");
          setOpen(true);
        }}
        className="cursor-pointer rounded-lg bg-sky-700 px-4 py-2 text-sm font-semibold text-white hover:bg-sky-800"
      >
        {isRequest ? "＋ 新規起票（承認が必要）" : "＋ 新規起票"}
      </button>
      {resultNotice}

      {/* 右側に開くパネル。refでこのdialogとpanelRefを紐付ける。 */}
      <dialog
        ref={panelRef}
        onClickCapture={preventRepeatedClick}
        onKeyDownCapture={preventRepeatedEnter}
        aria-labelledby={`${formId}-form-title`}
        onCancel={(event) => {
          // 送信中にEscapeで閉じて結果を見失わないようにする。
          event.preventDefault();
          if (event.currentTarget.open && !isSubmitting) closeForm();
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
            onClick={closeForm}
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
          ref={formRef}
          method="post"
          encType="multipart/form-data"
          noValidate
          onInput={(event) => {
            setErrorMessage("");
            // 入力し直した欄のエラーを消す。
            if (event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) {
              event.target.setCustomValidity("");
            }
          }}
          onSubmit={submit}
        >
          {/* 送信中は入力欄とボタンをまとめて無効にする。 */}
          <fieldset disabled={isSubmitting} className="min-w-0">
            <TicketContentFields formId={formId} />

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
                  <AssigneeOptions options={assigneeOptions} viewerEmployeeId={viewerEmployeeId} placeholder="未割当" />
                </select>
              </div>
            )}

            {/* キャンセルボタンと起票ボタンを右寄せで横に並べる。 */}
            <div className="mt-8 flex justify-end gap-3">
              {/* キャンセルボタン */}
              <button
                type="button"
                onClick={closeForm}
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
