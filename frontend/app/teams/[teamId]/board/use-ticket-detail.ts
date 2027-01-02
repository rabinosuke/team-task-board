import { useLayoutEffect, useRef, useState } from "react";
import { useTeamDialog } from "@/app/use-team-dialog";
import { useRouter } from "next/navigation";
import { previousActionEnded, useOpenDetail, useTeamAccess } from "../../team-access";
import type { BoardTicket, TicketContent, TicketDetail } from "@team-task-board/board-contracts/tickets";
import type { AssigneeFilter } from "./board-view";
import { readEditContent } from "./read-ticket-form";
import { differentEdit } from "./ticket-draft";
import { fetchTicketDetail, type AttachmentAddition } from "./ticket-api";
import { changeNotice, releaseNotice, submitChange, type Change } from "./ticket-change";
import { currentNotice, trackTicketChange, type ActionNotice, type ListSource } from "./ticket-notice";

export type TicketDetailPanelProps = {
  teamId: string;
  ticketId: string | null;
  boardTicket?: BoardTicket;
  viewerEmployeeId: string;
  source?: ListSource;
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
  const { reload: reloadTeam, checkpoint, observeList } = useTeamAccess();
  const panelRef = useTeamDialog(ticketId !== null, visible);
  const [detail, setDetail] = useState<DetailState>({ status: "loading" });
  const [attempt, setAttempt] = useState(0);
  const [pending, setPending] = useState<Change | null>(null);
  const saving = pending !== null;
  // 復帰時に最新の内容を取得しても、編集中の比較元を上書きしない。
  const [editing, setEditing] = useState<TicketDetail | null>(null);
  const [draft, setDraft] = useState<TicketContent | null>(null);
  const [uncertainEdit, setUncertainEdit] = useState(false);
  const [restoring, setRestoring] = useState(false);
  const editForm = useRef<HTMLFormElement>(null);
  const initialCard = useRef(boardTicket);
  const firstRead = useRef(true);
  const tracking = useRef<ReturnType<typeof trackTicketChange> | null>(null);
  const generation = useRef(0);
  // 添付確認欄とパネル全体のどちらを閉じても、結果不明を一度だけ照合する。
  const [addition, setAddition] = useState<(AttachmentAddition & { uncertain?: boolean }) | null>(null);
  const [attachmentNotice, setAttachmentNotice] = useState<{ error: boolean; text: string } | null>(null);
  const [notice, setNotice] = useState<ActionNotice | null>(null);

  // 詳細の再確認だけが失敗する場合も、一覧で判明した変更を取り消さない。
  useLayoutEffect(() => {
    if (!ticketId) return;
    return observeList?.(data => {
      if (!("columns" in data || "tickets" in data)) return;
      const card = "columns" in data ? data.columns.flatMap(column => column.tickets).find(item => item.id === ticketId) : null;
      const entry = "tickets" in data ? data.tickets.find(item => item.id === ticketId) : null;
      const latest = card ? { ...card, archivedAt: null } : entry ?? null;
      tracking.current?.observe(latest);
      setNotice(previous => currentNotice(previous, latest, source));
    });
  }, [observeList, source, ticketId]);

  useLayoutEffect(() => {
    const atOpen = generation.current;
    return () => {
      // 同じIDを開き直した場合も前の保存結果を反映しない。
      generation.current = atOpen + 1;
    };
  }, [teamId, ticketId]);

  function showDetail(ticket: TicketDetail | null) {
    // 取得中・一時的な失敗と、操作できなくなったことが確定した場合を分ける。
    if (!ticket?.canEdit) setAddition(null);
    if (ticket) setDetail({ status: "success", ticket });
    else setDetail({ status: "not-found" });
  }

  // 初期表示と復帰で同じ検査を使う。再確認の途中なら、失敗しても入力を壊さない。
  useOpenDetail(ticketId, attempt, async (signal, verifying) => {
    if (!ticketId) return;
    const result = await fetchTicketDetail(teamId, ticketId, signal);
    if (signal.aborted) return;
    if (!result.ok) {
      if (result.status === 401) return "expired";
      if (result.status !== 404) throw new Error("チケットを取得できません。");
      setEditing(null);
      setDraft(null);
      showDetail(null);
      return;
    }

    const ticket = result.ticket;
    tracking.current?.observe(ticket);
    setNotice(previous => currentNotice(previous, ticket, source));
    if (!ticket.canEdit) {
      // アーカイブ中は編集を止める。保存が競合して残した下書きも解除後に本人が復元できる。
      if (ticket.archivedAt === null) {
        setDraft(null);
      } else if (pending?.type === "edit") {
        // 送信中のfieldsetはFormDataに入らない。送信時に検査済みの3項目を残す。
        setDraft(pending.changes);
      } else if (editing && editForm.current && !editForm.current.querySelector("fieldset:disabled")) {
        const input = readEditContent(editForm.current, restoring && draft ? draft : editing);
        if (differentEdit(input, editing)) setDraft(input);
      }
      setEditing(null);
    }
    // 編集の確定後に応答だけ失う場合がある。現在値と同じ入力の再適用は促さない。
    setDraft(input => differentEdit(input, ticket));
    showDetail(ticket);
    // 開いた直後だけカードと照合する。保存後の取得とその再試行は、すでに一覧も更新している。
    const compareCard = firstRead.current && !verifying;
    firstRead.current = false;
    if (!compareCard) return;
    const { archivedAt, workStatus, title, dueDate, assigneeEmployeeId, assigneeName, attachments, canChangeStatus } = ticket;
    const card = initialCard.current;
    const changed = card && (card.workStatus !== workStatus || card.title !== title ||
      card.dueDate !== dueDate || card.assigneeEmployeeId !== assigneeEmployeeId ||
      card.assigneeName !== assigneeName || card.hasAttachments !== (attachments.length > 0) ||
      card.canChangeStatus !== canChangeStatus);
    if ((source === "board" && (archivedAt !== null || changed)) ||
        (source === "archived" && archivedAt === null) ||
        (source === "completed" && workStatus !== "done")) void reloadTeam();
  }, () => setDetail({ status: "error" }));

  function cancelEdit() {
    setEditing(null);
    setNotice(null);
  }

  function retryDetail() {
    setEditing(null);
    setDetail({ status: "loading" });
    setAttempt(previous => previous + 1);
  }

  function reload(saved = false) {
    retryDetail();
    void reloadTeam(saved ? "saved" : "update");
  }

  async function save(change: Change): Promise<"retry" | void> {
    if (saving || detail.status !== "success" || detail.ticket.id !== ticketId) return;
    const current = generation.current;
    const sameLogin = checkpoint();
    // 再確認で一時的に閉じた間も、元の詳細が残っていれば保存結果を受け取る。
    const active = () => current === generation.current && panelRef.current !== null;
    const watch = trackTicketChange(detail.ticket, source, change.type === "assignment");
    tracking.current = watch;
    setPending(change);
    setNotice(null);
    setAttachmentNotice(null);
    try {
      const original = change.type === "edit" && editing ? editing : detail.ticket;
      const result = await submitChange(teamId, original, change);
      if (!active()) return;
      if ((result.status === 401 || result.status === 403) && !sameLogin()) {
        // チェック開始だけで社員交代とは決めない。現在の権限とアーカイブ状態で退避・破棄を決める。
        setNotice({ error: true, text: previousActionEnded });
        if (change.type === "attachment" && change.change.type === "add") return "retry";
        if (change.type === "edit" && result.status === 403) void reloadTeam("verify");
        return;
      }
      if (result.status === 401) {
        panelRef.current?.close();
        router.replace("/login");
        return;
      }
      if (change.type === "attachment" && (result.ticket || result.status === 204)) setAddition(null);
      if (result.status === 204) {
        if (change.type === "edit") setDraft(null);
        setNotice({ error: false, text: "保存しました。最新の詳細を再取得します。" });
        if (sameLogin()) reload(true);
        else {
          setEditing(null);
          void reloadTeam("saved", sameLogin);
        }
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
          if (sameLogin()) showDetail(result.ticket);
          void reloadTeam(conflict ? "update" : "saved", sameLogin);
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
        setEditing(null);
        showDetail(null);
        void reloadTeam();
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
          setEditing(null);
          if (change.type === "edit") {
            setUncertainEdit(false);
            setDraft(change.changes);
          }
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
      setEditing(null);
      if (sameLogin()) showDetail(ticket);
      // 表示方法・絞り込みと詳細パネルを維持して、開いている一覧の件数と行を更新する。
      void reloadTeam(result.status === 200 ? "saved" : "update", sameLogin);
      const message = changeNotice(change, ticket, result.status, statusLabels, viewerEmployeeId, filter);
      if (change.type === "edit") {
        setUncertainEdit(false);
        setDraft(differentEdit(message.draft ?? null, ticket));
      }
      const extra = change.type === "status" ? releaseNotice(detail.ticket, ticket, result.status) : "";
      const { archivedAt, workStatus, assigneeEmployeeId } = ticket;
      if (change.type !== "edit" && !watch.accepts(ticket)) return;
      setNotice({
        error: message.error, text: message.text + extra,
        expected: change.type === "edit" ? undefined : {
          archivedAt, workStatus, assigneeEmployeeId, assignment: change.type === "assignment",
        },
      });
    } catch {
      if (!active()) return;
      if (change.type === "attachment" && change.change.type === "add") {
        // 権限解除後に古い応答が届いても、破棄したファイルや再送案内を戻さない。
        const { operationId } = change.change;
        setAddition(current => current?.operationId === operationId ? { ...current, uncertain: true } : current);
        return "retry";
      }
      if (change.type === "edit") {
        setUncertainEdit(true);
        setDraft(change.changes);
      }
      // 変更が確定している可能性がある。次の比較元が取れるまで古い操作欄を出さない。
      setNotice({ error: true, text: "保存結果を確認できません。最新の詳細を確認してください。" });
      if (sameLogin()) reload();
      else {
        setEditing(null);
        void reloadTeam("update", sameLogin);
      }
    } finally {
      tracking.current = null;
      if (active()) setPending(null);
    }
  }

  function clearPanel() {
    if (addition?.uncertain) void reloadTeam();
    setAddition(null);
    setAttachmentNotice(null);
    cancelEdit();
    setDetail({ status: "loading" });
  }

  return {
    panelRef, editForm, detail, saving, editing, notice, save, cancelEdit, clearPanel, retryDetail,
    attachmentNotice: attachmentNotice ?? (addition?.uncertain && pending?.type !== "attachment" ? {
      error: true, text: "追加結果が不明です。このまま「追加する」で再送できます。キャンセル時は最新の一覧を確認します。",
    } : null),
    draft, restoring, uncertainEdit, addition, setAddition,
    startEdit: (restore = false) => { setRestoring(restore); setNotice(null); setEditing(detail.status === "success" ? detail.ticket : null); },
    checkAttachmentsAfterCancel: () => {
      if (!addition?.uncertain) return;
      setAttachmentNotice({ error: true, text: "追加結果を最新の一覧で確認してください。選び直すと新しい追加になります。" });
      reload();
    },
    clearAttachmentNotice: () => setAttachmentNotice(null),
  };
}
