import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { TicketContent, TicketDetail, WorkStatus } from "@team-task-board/board-contracts/tickets";
import { matchesAssignee, type AssigneeFilter } from "./board-view";
import TicketAssignmentControls from "./ticket-assignment";
import TicketEditForm from "./ticket-edit-form";
import TicketStatus from "./ticket-status";
import {
  fetchTicketDetail, sendArchiveChange, sendAssignmentChange, sendAttachmentChange, sendStatusChange, sendTicketEdit,
  type AttachmentChange,
} from "./ticket-api";
import { TicketInfo } from "./ticket-card";
import TicketAttachments from "./ticket-attachments";
import TicketHistory from "./ticket-history";
import TicketTime from "./ticket-time";

type TicketDetailPanelProps = {
  teamId: string;
  ticketId: string | null;
  viewerEmployeeId: string;
  source?: "board" | "completed" | "archived";
  filter: AssigneeFilter;
  statusLabels: Record<string, string>;
  onClose: () => void;
};

type Change =
  | { type: "archive" }
  | { type: "attachment"; change: AttachmentChange }
  | { type: "edit"; changes: TicketContent }
  | { type: "status"; next: WorkStatus }
  | { type: "assignment"; next: string | null };

function submitChange(teamId: string, ticket: TicketDetail, change: Change) {
  const { id, title, description, dueDate, assigneeEmployeeId } = ticket;
  switch (change.type) {
    case "archive":
      return sendArchiveChange(teamId, id, ticket.archivedAt);
    case "attachment":
      return sendAttachmentChange(teamId, id, change.change);
    case "status":
      return sendStatusChange(teamId, ticket, change.next);
    case "edit":
      return sendTicketEdit(teamId, id, {
        expected: { title, description, dueDate },
        changes: change.changes,
      });
    case "assignment":
      return sendAssignmentChange(teamId, id, {
        expectedAssigneeEmployeeId: assigneeEmployeeId,
        assigneeEmployeeId: change.next,
      });
  }
}

// 詳細パネルの状態。取得成功時だけ詳細データを持つ。
type DetailState =
  | { status: "loading" }
  | { status: "success"; ticket: TicketDetail }
  | { status: "not-found" }
  | { status: "error" };

// 画面全体で1つのパネルを持ち、ステータス変更で行が移動・消失しても詳細を保つ。
export default function TicketDetailPanel({
  teamId, ticketId, viewerEmployeeId, source = "board", filter, statusLabels, onClose,
}: TicketDetailPanelProps) {
  const router = useRouter();
  const panelRef = useRef<HTMLDialogElement>(null);
  const [detail, setDetail] = useState<DetailState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [attachmentNotice, setAttachmentNotice] = useState<{ error: boolean; text: string } | null>(null);
  const [notice, setNotice] = useState<{ error: boolean; text: string; draft?: TicketContent } | null>(null);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    return () => panel?.close();
  }, []);

  // 初期表示はIDがないので通信しない。カードを選んだときと再試行時だけ取得する。
  useEffect(() => {
    const panel = panelRef.current;
    if (!ticketId || !panel) return;
    if (!panel.open) panel.showModal();

    const controller = new AbortController();
    async function loadDetail(id: string, dialog: HTMLDialogElement) {
      try {
        const result = await fetchTicketDetail(teamId, id, controller.signal);
        if (controller.signal.aborted || !dialog.open) return;

        if (result.ok) {
          setDetail({ status: "success", ticket: result.ticket });
          // 別の人の操作で一覧の対象外になった場合も、詳細は閉じずに行を更新する。
          const { archivedAt, workStatus } = result.ticket;
          if ((source === "board" && archivedAt !== null) ||
              (source === "archived" && archivedAt === null) ||
              (source === "completed" && workStatus !== "done")) router.refresh();
        } else if (result.status === 401) {
          dialog.close();
          router.replace("/login");
        } else {
          setDetail({ status: result.status === 404 ? "not-found" : "error" });
        }
      } catch {
        if (!controller.signal.aborted && dialog.open) setDetail({ status: "error" });
      }
    }

    void loadDetail(ticketId, panel);
    // 閉じた後や再試行前の古い応答は反映しない。
    return () => controller.abort();
  }, [teamId, ticketId, attempt, router, source]);

  function cancelEdit() {
    setEditing(false);
    setNotice(null);
  }

  async function save(change: Change) {
    if (saving || detail.status !== "success") return;
    setSaving(true);
    setNotice(null);
    setAttachmentNotice(null);
    try {
      const result = await submitChange(teamId, detail.ticket, change);
      if (result.status === 401) {
        panelRef.current?.close();
        router.replace("/login");
        return;
      }
      if (change.type === "attachment") {
        if (result.ticket) {
          const conflict = result.status === 409;
          setAttachmentNotice({
            error: conflict,
            text: conflict ? "添付件数の上限を超えるため追加できませんでした。最新の一覧を表示しています。"
              : change.change.type === "add" ? "添付資料を追加しました。" : "添付資料を削除しました。",
          });
          setDetail({ status: "success", ticket: result.ticket });
          router.refresh();
          return;
        }
        if (result.status === 403 || result.status === 404) {
          // 対象ファイルだけが削除済みのこともあるため、チケットの閲覧可否を取り直す。
          setAttachmentNotice({
            error: true,
            text: result.status === 403 ? "添付資料を変更する権限がありません。" : "対象の添付資料が見つかりません。",
          });
          setDetail({ status: "loading" });
          setAttempt((previous) => previous + 1);
          router.refresh();
          return;
        }
        if ("message" in result && typeof result.message === "string") {
          setAttachmentNotice({ error: true, text: result.message });
          return;
        }
        throw new Error("添付の保存結果が不明です。");
      }
      if (result.status === 404) {
        setEditing(false);
        setDetail({ status: "not-found" });
        router.refresh();
        return;
      }
      if (!result.ticket) {
        if (result.status === 400 && change.type === "edit") {
          setNotice({ error: true, text: "タイトル・説明・期限を確認してください。" });
          return;
        }
        if (result.status === 400 || result.status === 403) {
          setEditing(false);
          const messages = {
            archive: "アーカイブ操作ができませんでした。最新の権限を確認してください。",
            edit: "編集する権限がありません。最新の内容を表示しています。",
            status: "ステータスを変更できません。最新の権限と担当者を確認してください。",
            assignment: "変更できませんでした。権限と候補を再確認してください。",
          };
          setNotice({ error: true, text: messages[change.type] });
          router.refresh();
          setDetail({ status: "loading" });
          setAttempt((previous) => previous + 1);
          return;
        }
        throw new Error("保存結果が不明です。");
      }

      const ticket = result.ticket;
      setEditing(false);
      setDetail({ status: "success", ticket });
      // 表示方法・絞り込みと詳細パネルを維持して、開いている一覧の件数と行を更新する。
      router.refresh();
      if (change.type === "archive") {
        const conflict = result.status === 409;
        const archived = ticket.archivedAt !== null;
        setNotice({
          error: conflict,
          text: conflict
            ? `アーカイブ状態が変更されました。現在は${archived ? "アーカイブ済み" : "解除済み"}です。`
            : archived ? "アーカイブしました。アーカイブ一覧で確認できます。"
              : ticket.workStatus === "done"
                ? "アーカイブを解除しました。完了済み一覧で確認できます。"
                : `アーカイブを解除しました。現在は「${statusLabels[ticket.workStatus]}」です。`,
        });
        return;
      }
      if (change.type === "edit") {
        if (result.status === 409) {
          setNotice({
            error: true,
            text: "ほかの人が先に編集したため保存できませんでした。最新の内容を表示しています。",
            draft: change.changes,
          });
        } else {
          setNotice({ error: false, text: "チケットを保存しました。" });
        }
        return;
      }

      if (change.type === "status") {
        const label = statusLabels[ticket.workStatus];
        const conflict = result.status === 409 || ticket.workStatus !== change.next;
        setNotice({
          error: conflict,
          text: conflict
            ? `担当者またはステータスが変わりました。現在は「${label}」です。`
            : `ステータスを「${label}」に変更しました。`,
        });
        return;
      }

      const next = change.next;
      if (result.status === 409 || ticket.assigneeEmployeeId !== next) {
        const name = ticket.assigneeEmployeeId ? ticket.assigneeName ?? "氏名未取得" : "未割当";
        setNotice({ error: true, text: `ほかの人が担当者を変更しました。現在の担当者は「${name}」です。` });
        return;
      }
      const mine = next === viewerEmployeeId;
      let text = mine ? "自分の担当になりました。" : next ? "担当者を変更しました。" : "未割当に戻しました。";
      if (!matchesAssignee(next, filter, viewerEmployeeId)) {
        const destination = mine ? "自分の担当" : next ? "すべて" : "未割当";
        text += `現在の絞り込みの対象外です。「${destination}」で確認できます。`;
      }
      setNotice({ error: false, text });
    } catch {
      const show = change.type === "attachment" ? setAttachmentNotice : setNotice;
      show({ error: true, text: "保存結果を確認できません。再送する前に詳細を開き直してください。" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog
      ref={panelRef}
      aria-label="チケット詳細"
      onCancel={(event) => {
        if (saving || editing) event.preventDefault();
        if (!saving && editing) cancelEdit();
      }}
      onClose={(event) => {
        // 閉じるボタンとEscキーの両方に対応する。
        if (event.currentTarget.open) return;
        onClose();
        setAttachmentNotice(null);
        cancelEdit();
        setDetail({ status: "loading" });
      }}
      className="m-0 ml-auto h-dvh max-h-none w-full max-w-md bg-white p-6 text-slate-900 wrap-anywhere backdrop:bg-black/40 dark:bg-slate-900 dark:text-slate-100"
    >
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-xl font-bold">
          {editing ? "チケットを編集" : detail.status === "success" ? detail.ticket.title : "チケット詳細"}
        </h2>
        <button
          type="button"
          disabled={saving}
          onClick={() => panelRef.current?.close()}
          className="shrink-0 rounded border px-3 py-2"
        >
          閉じる
        </button>
      </div>

      <div className="mt-6 space-y-2">
        {detail.status === "loading" && (
          <p role="status">詳細を読み込み中…</p>
        )}

        {detail.status === "success" && editing && (
          <TicketEditForm
            ticket={detail.ticket}
            saving={saving}
            error={notice?.text}
            onCancel={cancelEdit}
            onSave={(changes) => save({ type: "edit", changes })}
          />
        )}

        {/* 詳細APIから取得した1件を表示する。 */}
        {detail.status === "success" && !editing && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-sm font-medium tabular-nums">
                チケット #{detail.ticket.ticketNo}
              </span>

              {!detail.ticket.canChangeStatus && (
                <span className="rounded-full bg-sky-100 px-3 py-1 text-sm font-medium text-sky-900">
                  {statusLabels[detail.ticket.workStatus]}
                </span>
              )}
              {detail.ticket.canArchive && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => save({ type: "archive" })}
                  className="ml-auto flex items-center gap-1.5 rounded-md border border-slate-300 px-3 py-1.5 text-sm font-medium enabled:hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:enabled:hover:bg-slate-800"
                >
                  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none"
                    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                    <path d={detail.ticket.archivedAt ? "M9 4 4 9l5 5M4 9h10a6 6 0 0 1 0 12h-2" : "M3 4h18v5H3zM5 9v11h14V9M10 13h4"} />
                  </svg>
                  {detail.ticket.archivedAt ? "アーカイブを解除する" : "アーカイブする"}
                </button>
              )}
              {detail.ticket.canEdit && (
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => {
                    setNotice(null);
                    setEditing(true);
                  }}
                  className="flex items-center gap-1.5 rounded-md border border-sky-700 px-3 py-1.5 text-sm font-semibold text-sky-800 hover:bg-sky-50 dark:border-sky-400 dark:text-sky-300 dark:hover:bg-sky-950"
                >
                  <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none"
                    stroke="currentColor" strokeWidth="2" strokeLinejoin="round">
                    <path d="M4 16 16 4l4 4L8 20H4v-4ZM14 6l4 4" />
                  </svg>
                  編集
                </button>
              )}
            </div>

            {source === "completed" && detail.ticket.workStatus !== "done" && (
              <p role="status" className="rounded-lg bg-sky-50 p-3 text-sm text-sky-900 dark:bg-sky-950 dark:text-sky-100">
                完了済み一覧から外れました。ボードで確認できます。
              </p>
            )}

            {/* アーカイブは作業ステータスと別に表示する。 */}
            {detail.ticket.archivedAt !== null && (
              <p className="flex flex-wrap items-center gap-2 rounded-lg bg-slate-100 p-3 text-sm text-slate-800 dark:bg-slate-800 dark:text-slate-200">
                <span className="font-semibold">アーカイブ済み</span>
                <TicketTime value={detail.ticket.archivedAt} />
              </p>
            )}

            {detail.ticket.canChangeStatus && (
              <TicketStatus
                current={detail.ticket.workStatus}
                labels={statusLabels}
                saving={saving}
                onChange={(next) => save({ type: "status", next })}
              />
            )}

            {/* 担当者と期限はカードと同じルールで表示する。 */}
            <div className="space-y-2 border-y border-slate-200 py-4 dark:border-slate-700">
              <TicketInfo ticket={detail.ticket} viewerEmployeeId={viewerEmployeeId} />
              <TicketAssignmentControls
                key={detail.ticket.assigneeEmployeeId ?? "unassigned"}
                assignment={detail.ticket.assignment}
                viewerEmployeeId={viewerEmployeeId}
                saving={saving}
                onChange={(next) => save({ type: "assignment", next })}
              />
              {saving && <p role="status" className="text-sm">変更を保存中…</p>}
              {notice && (
                <p
                  role={notice.error ? "alert" : "status"}
                  className={notice.error
                    ? "rounded-md bg-amber-50 p-3 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-200"
                    : "rounded-md bg-emerald-50 p-3 text-sm text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200"}
                >
                  {notice.text}
                </p>
              )}
              {notice?.draft && (
                <details className="rounded-md border border-slate-300 p-3 text-sm">
                  <summary className="cursor-pointer font-medium">保存されなかった入力内容</summary>
                  <p className="mt-2">{notice.draft.title}</p>
                  <p className="my-2 whitespace-pre-wrap">{notice.draft.description ?? "説明なし"}</p>
                  <p>{notice.draft.dueDate ?? "期限なし"}</p>
                </details>
              )}
            </div>

            <section>
              <h3 className="font-semibold">説明</h3>
              <p className="mt-2 whitespace-pre-wrap wrap-anywhere">
                {detail.ticket.description?.trim()
                  ? detail.ticket.description
                  : "説明なし"}
              </p>
            </section>

            <TicketAttachments
              key={`${detail.ticket.id}-${detail.ticket.archivedAt}`}
              teamId={teamId}
              ticketId={detail.ticket.id}
              attachments={detail.ticket.attachments}
              canAdd={detail.ticket.canEdit}
              saving={saving}
              notice={attachmentNotice}
              clearNotice={() => setAttachmentNotice(null)}
              onChange={(change) => save({ type: "attachment", change })}
            />

            <TicketHistory events={detail.ticket.events} statusLabels={statusLabels} />
          </div>
        )}

        {detail.status === "not-found" && (
          <p role="alert">チケットが見つかりません。</p>
        )}

        {detail.status === "error" && (
          <>
            <p role="alert">チケット詳細を取得できませんでした。</p>
            <button
              type="button"
              onClick={() => {
                setDetail({ status: "loading" });
                setAttempt((previous) => previous + 1);
              }}
              className="rounded border px-3 py-2"
            >
              再試行
            </button>
          </>
        )}
      </div>
    </dialog>
  );
}
