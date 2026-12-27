import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { TicketDetail } from "@team-task-board/board-contracts/tickets";
import { fetchTicketDetail } from "./ticket-api";
import { TicketInfo } from "./ticket-card";
import TicketAttachments from "./ticket-attachments";
import TicketHistory from "./ticket-history";

type TicketDetailPanelProps = {
  teamId: string;
  ticketId: string | null;
  viewerEmployeeId: string;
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
  teamId, ticketId, viewerEmployeeId, statusLabels, onClose,
}: TicketDetailPanelProps) {
  const router = useRouter();
  const panelRef = useRef<HTMLDialogElement>(null);
  const [detail, setDetail] = useState<DetailState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);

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

  return (
    <dialog
      ref={panelRef}
      aria-label="チケット詳細"
      onClose={(event) => {
        // 閉じるボタンとEscキーの両方に対応する。
        if (event.currentTarget.open) return;
        onClose();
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
