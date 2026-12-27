import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { TicketDetail } from "@team-task-board/board-contracts/tickets";
import { matchesAssignee, type AssigneeFilter } from "./board-view";
import TicketAssignmentControls from "./ticket-assignment";
import { fetchTicketDetail, sendAssignmentChange } from "./ticket-api";
import { TicketInfo } from "./ticket-card";
import TicketAttachments from "./ticket-attachments";
import TicketHistory from "./ticket-history";

type TicketDetailPanelProps = {
  teamId: string;
  ticketId: string | null;
  viewerEmployeeId: string;
  filter: AssigneeFilter;
  statusLabels: Record<string, string>;
  onClose: () => void;
};

// 詳細パネルの状態。取得成功時だけ詳細データを持つ。
type DetailState =
  | { status: "loading" }
  | { status: "success"; ticket: TicketDetail }
  | { status: "not-found" }
  | { status: "error" };

// ボード全体で1つのパネルを持ち、カードの位置が変わっても開いた状態を保つ。
export default function TicketDetailPanel({
  teamId, ticketId, viewerEmployeeId, filter, statusLabels, onClose,
}: TicketDetailPanelProps) {
  const router = useRouter();
  const panelRef = useRef<HTMLDialogElement>(null);
  const [detail, setDetail] = useState<DetailState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);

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
  }, [teamId, ticketId, attempt, router]);

  async function changeAssignee(next: string | null) {
    if (saving || detail.status !== "success") return;
    setSaving(true);
    setNotice(null);
    try {
      const result = await sendAssignmentChange(teamId, detail.ticket.id, {
        expectedAssigneeEmployeeId: detail.ticket.assigneeEmployeeId,
        assigneeEmployeeId: next,
      });
      if (result.status === 401) {
        panelRef.current?.close();
        router.replace("/login");
        return;
      }
      if (result.status === 404) {
        setDetail({ status: "not-found" });
        router.refresh();
        return;
      }
      if (!result.ticket) {
        if (result.status === 400 || result.status === 403) {
          setNotice({ error: true, text: "変更できませんでした。権限と候補を再確認してください。" });
          setDetail({ status: "loading" });
          setAttempt((previous) => previous + 1);
          return;
        }
        throw new Error("担当変更の結果が不明です。");
      }

      const ticket = result.ticket;
      setDetail({ status: "success", ticket });
      // 選択中の表示方法・絞り込みと詳細パネルを維持して、ボードの件数と行を更新する。
      router.refresh();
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
      setNotice({ error: true, text: "保存結果を確認できません。再送する前に詳細を開き直してください。" });
    } finally {
      setSaving(false);
    }
  }

  return (
    <dialog
      ref={panelRef}
      aria-label="チケット詳細"
      onCancel={(event) => { if (saving) event.preventDefault(); }}
      onClose={(event) => {
        // 閉じるボタンとEscキーの両方に対応する。
        if (event.currentTarget.open) return;
        onClose();
        setNotice(null);
        setDetail({ status: "loading" });
      }}
      className="m-0 ml-auto h-dvh max-h-none w-full max-w-md bg-white p-6 text-slate-900 wrap-anywhere backdrop:bg-black/40 dark:bg-slate-900 dark:text-slate-100"
    >
      <div className="flex items-start justify-between gap-3">
        <h2 className="text-xl font-bold">
          {detail.status === "success" ? detail.ticket.title : "チケット詳細"}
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

        {/* 詳細APIから取得した1件を表示する。 */}
        {detail.status === "success" && (
          <div className="space-y-6">
            <div className="flex flex-wrap items-center gap-3">
              <span className="text-sm font-medium tabular-nums">
                チケット #{detail.ticket.ticketNo}
              </span>

              <span className="rounded-full bg-sky-100 px-3 py-1 text-sm font-medium text-sky-900">
                {statusLabels[detail.ticket.workStatus]}
              </span>
            </div>

            {/* アーカイブは作業ステータスと別に表示する。 */}
            {detail.ticket.archivedAt !== null && (
              <p className="rounded bg-slate-100 p-3 text-sm text-slate-800">
                アーカイブ済み
              </p>
            )}

            {/* 担当者と期限はカードと同じルールで表示する。 */}
            <div className="space-y-2 border-y border-slate-200 py-4 dark:border-slate-700">
              <TicketInfo ticket={detail.ticket} viewerEmployeeId={viewerEmployeeId} />
              <TicketAssignmentControls
                key={detail.ticket.assigneeEmployeeId ?? "unassigned"}
                assignment={detail.ticket.assignment}
                viewerEmployeeId={viewerEmployeeId}
                saving={saving}
                onChange={changeAssignee}
              />
              {saving && <p role="status" className="text-sm">担当者を変更中…</p>}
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
              key={detail.ticket.id}
              teamId={teamId}
              ticketId={detail.ticket.id}
              attachments={detail.ticket.attachments}
            />

            <TicketHistory events={detail.ticket.events} />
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
