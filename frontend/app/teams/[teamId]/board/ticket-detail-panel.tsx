import { preventRepeatedClick, preventRepeatedEnter } from "@/app/prevent-repeated-action";
import { useTicketDetail, type TicketDetailPanelProps } from "./use-ticket-detail";
import TicketAssignmentControls from "./ticket-assignment";
import TicketEditForm from "./ticket-edit-form";
import TicketStatus from "./ticket-status";
import { TicketInfo } from "./ticket-card";
import TicketAttachments from "./ticket-attachments";
import TicketHistory from "./ticket-history";
import TicketTime from "./ticket-time";

export default function TicketDetailPanel(props: TicketDetailPanelProps) {
  const { teamId, viewerEmployeeId, source = "board", statusLabels, onClose } = props;
  const {
    panelRef, editForm, detail, editing, saving, notice, attachmentNotice, save,
    cancelEdit, startEdit, clearPanel, clearAttachmentNotice, retryDetail,
    draft, restoring, uncertainEdit, addition, setAddition, checkAttachmentsAfterCancel,
  } = useTicketDetail(props);

  // 利用者が閉じたときだけ編集内容を破棄する。再確認のための close では破棄しない。
  function close() {
    if (saving || !panelRef.current?.open) return;
    panelRef.current.close();
    onClose();
    clearPanel();
  }

  return (
    <dialog
      ref={panelRef}
      onClickCapture={preventRepeatedClick}
      onKeyDownCapture={preventRepeatedEnter}
      aria-label="チケット詳細"
      onCancel={(event) => {
        event.preventDefault();
        if (saving || !event.currentTarget.open) return;
        if (editing) cancelEdit();
        else close();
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
          onClick={close}
          className="shrink-0 rounded border px-3 py-2"
        >
          閉じる
        </button>
      </div>

      <div className="mt-6 space-y-2">
        {detail.status !== "success" && notice && !notice.error && (
          <p role="status" className="text-emerald-700 dark:text-emerald-200">保存しました。</p>
        )}
        {detail.status !== "success" && detail.status !== "not-found" && notice?.error && (
          <p role="alert" className="text-sm">{notice.text}</p>
        )}
        {detail.status === "loading" && (
          <p role="status">詳細を読み込み中…</p>
        )}

        {detail.status === "success" && editing && (
          <TicketEditForm
            formRef={editForm}
            ticket={editing}
            initial={restoring && draft ? draft : editing}
            saving={saving}
            error={notice?.text}
            onCancel={cancelEdit}
            onSave={(changes) => save({ type: "edit", changes })}
          />
        )}

        {/* 詳細APIから取得した1件を表示する。 */}
        {detail.status === "success" && (
          <div hidden={editing !== null} className="space-y-6">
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
                  onClick={() => startEdit()}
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

            {source === "completed" && detail.ticket.archivedAt === null && detail.ticket.workStatus !== "done" && (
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
              {draft && (
                <details className="rounded-md border border-slate-300 p-3 text-sm">
                  <summary className="cursor-pointer font-medium">{uncertainEdit ? "保存時の入力内容" : "保存されなかった入力内容"}</summary>
                  <p className="mt-2">{draft.title}</p>
                  <p className="my-2 whitespace-pre-wrap">{draft.description ?? "説明なし"}</p>
                  <p>{draft.dueDate ?? "期限なし"}</p>
                  {detail.ticket.canEdit && (
                    <button type="button" disabled={saving} className="mt-3 underline" onClick={() => startEdit(true)}>
                      入力を復元して編集
                    </button>
                  )}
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
              key={`${detail.ticket.id}-${detail.ticket.archivedAt}-${detail.ticket.canEdit}`}
              teamId={teamId}
              ticketId={detail.ticket.id}
              attachments={detail.ticket.attachments}
              canAdd={detail.ticket.canEdit}
              addition={addition}
              setAddition={setAddition}
              saving={saving}
              notice={attachmentNotice}
              clearNotice={clearAttachmentNotice}
              onCheck={checkAttachmentsAfterCancel}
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
              onClick={retryDetail}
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
