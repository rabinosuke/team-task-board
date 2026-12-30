import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { BoardTicket, TicketContent, TicketDetail } from "@team-task-board/board-contracts/tickets";
import type { AssigneeFilter } from "./board-view";
import { fetchTicketDetail } from "./ticket-api";
import { changeNotice, releaseNotice, submitChange, type Change } from "./ticket-change";

export type TicketDetailPanelProps = {
  teamId: string;
  ticketId: string | null;
  boardTicket?: BoardTicket;
  viewerEmployeeId: string;
  source?: "board" | "completed" | "archived";
  visible?: boolean;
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

// 画面全体で1つのパネルを持ち、ステータス変更で行が移動・消失しても詳細を保つ。
export function useTicketDetail({
  teamId, ticketId, boardTicket, viewerEmployeeId, source = "board", visible = true, filter, statusLabels,
}: TicketDetailPanelProps) {
  const router = useRouter();
  const panelRef = useRef<HTMLDialogElement>(null);
  const [detail, setDetail] = useState<DetailState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<TicketContent | null>(null);
  const [restoring, setRestoring] = useState(false);
  const initialCard = useRef(boardTicket);
  const generation = useRef(0);
  const [attachmentNotice, setAttachmentNotice] = useState<{ error: boolean; text: string } | null>(null);
  const [notice, setNotice] = useState<{ error: boolean; text: string } | null>(null);

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const atOpen = generation.current;
    return () => {
      // 同じIDを開き直した場合も前の保存結果を反映しない。
      generation.current = atOpen + 1;
      panel?.close();
    };
  }, [teamId, ticketId]);

  // メンバー管理で権限の再確認が終わったら、隠していた詳細内で操作を再開できるようにする。
  useLayoutEffect(() => {
    const panel = panelRef.current;
    if (visible && panel?.open && !panel.contains(document.activeElement)) panel.focus();
  }, [visible]);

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
          const { archivedAt, workStatus, title, dueDate, assigneeEmployeeId, assigneeName, attachments, canChangeStatus } = result.ticket;
          const card = initialCard.current;
          const changed = card && (card.workStatus !== workStatus || card.title !== title ||
            card.dueDate !== dueDate || card.assigneeEmployeeId !== assigneeEmployeeId ||
            card.assigneeName !== assigneeName || card.hasAttachments !== (attachments.length > 0) ||
            card.canChangeStatus !== canChangeStatus);
          if ((source === "board" && (archivedAt !== null || changed)) ||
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

  function reload() {
    setEditing(false);
    setDetail({ status: "loading" });
    setAttempt(previous => previous + 1);
    router.refresh();
  }

  async function save(change: Change): Promise<"retry" | void> {
    if (saving || detail.status !== "success" || detail.ticket.id !== ticketId) return;
    const current = generation.current;
    const active = () => current === generation.current && panelRef.current?.open;
    setSaving(true);
    setNotice(null);
    setAttachmentNotice(null);
    try {
      const result = await submitChange(teamId, detail.ticket, change);
      if (!active()) return;
      if (result.status === 401) {
        panelRef.current?.close();
        router.replace("/login");
        return;
      }
      if (result.status === 204) {
        if (change.type === "edit") setDraft(null);
        setNotice({ error: false, text: "保存しました。最新の詳細を再取得します。" });
        reload();
        return;
      }
      if (change.type === "attachment") {
        if (result.ticket) {
          const conflict = result.status === 409;
          setAttachmentNotice({
            error: conflict,
            text: conflict ? "添付件数の上限を超えるため追加できませんでした。最新の一覧を表示しています。"
              : "replayed" in result && result.replayed
                ? "受付済みの操作です。重複して追加せず、現在の添付資料を表示しています。"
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
          reload();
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
        if (result.status === 413 && change.type === "edit") {
          setNotice({ error: true, text: "送信サイズの上限を超えました。本文を短くしてください。" });
          return;
        }
        if (result.status === 400 && change.type === "edit") {
          setNotice({ error: true, text: "タイトル・説明・期限を確認してください。" });
          return;
        }
        if (result.status === 400 || result.status === 403) {
          setEditing(false);
          if (change.type === "edit") setDraft(change.changes);
          const messages = {
            archive: "アーカイブ操作ができませんでした。最新の権限を確認してください。",
            edit: "編集する権限がありません。最新の内容を表示しています。",
            status: "ステータスを変更できません。最新の権限と担当者を確認してください。",
            assignment: "変更できませんでした。権限と候補を再確認してください。",
          };
          setNotice({ error: true, text: messages[change.type] });
          reload();
          return;
        }
        throw new Error("保存結果が不明です。");
      }

      const ticket = result.ticket;
      setEditing(false);
      setDetail({ status: "success", ticket });
      // 表示方法・絞り込みと詳細パネルを維持して、開いている一覧の件数と行を更新する。
      router.refresh();
      const message = changeNotice(change, ticket, result.status, statusLabels, viewerEmployeeId, filter);
      if (change.type === "edit") setDraft(message.draft ?? null);
      const extra = change.type === "status" ? releaseNotice(detail.ticket, ticket, result.status) : "";
      setNotice({ error: message.error, text: message.text + extra });
    } catch {
      if (!active()) return;
      if (change.type === "attachment" && change.change.type === "add") {
        setAttachmentNotice({ error: true, text: "追加結果が不明です。このまま「追加する」で再送できます。キャンセル時は最新の一覧を確認します。" });
        return "retry";
      }
      const show = change.type === "attachment" ? setAttachmentNotice : setNotice;
      show({ error: true, text: "保存結果を確認できません。再送する前に詳細を開き直してください。" });
    } finally {
      if (active()) setSaving(false);
    }
  }

  function clearPanel() {
    setAttachmentNotice(null);
    cancelEdit();
    setDetail({ status: "loading" });
  }

  return {
    panelRef, detail, saving, editing, notice, attachmentNotice, save, cancelEdit, clearPanel, reload,
    draft, restoring,
    startEdit: (restore = false) => { setRestoring(restore); setNotice(null); setEditing(true); },
    checkAttachmentsAfterCancel: () => {
      setAttachmentNotice({ error: true, text: "追加結果を最新の一覧で確認してください。選び直すと新しい追加になります。" });
      reload();
    },
    clearAttachmentNotice: () => setAttachmentNotice(null),
  };
}
