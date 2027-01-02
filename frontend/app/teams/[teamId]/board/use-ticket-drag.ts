import { useEffect, useLayoutEffect, useRef, useState, type DragEvent } from "react";
import { useRouter } from "next/navigation";
import { previousActionEnded, useTeamAccess } from "@/app/teams/team-access";
import type { BoardTicket, WorkStatus } from "@team-task-board/board-contracts/tickets";
import { canDropTicket } from "./board-view";
import { sendStatusChange } from "./ticket-api";
import { releaseNotice } from "./ticket-change";

const ticketType = "application/x-team-task-board-ticket";
type Notice = { error: boolean; text: string };

export function useTicketDrag(teamId: string, labels: Record<string, string>) {
  const router = useRouter();
  const { reload, checkpoint, refreshingDetail } = useTeamAccess();
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const [source, setSource] = useState<BoardTicket | null>(null);
  const [hover, setHover] = useState<WorkStatus | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);

  useEffect(() => {
    if (!notice || notice.error) return;
    const timer = window.setTimeout(() => setNotice(null), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  function endDrag() {
    setSource(null);
    setHover(null);
  }

  function cardProps(ticket: BoardTicket) {
    return {
      disabled: busy,
      draggable: ticket.canChangeStatus && !busy && !refreshingDetail,
      onDragStart(event: DragEvent) {
        if (!ticket.canChangeStatus || busy || refreshingDetail) {
          event.preventDefault();
          return;
        }
        event.dataTransfer.setData(ticketType, ticket.id);
        event.dataTransfer.effectAllowed = "move";
        setNotice(null);
        setSource(ticket);
      },
      onDragEnd: endDrag,
    };
  }

  // カードの位置と件数は画面で先に変更せず、保存後にボードAPIの結果で更新する。
  async function move(ticket: BoardTicket, target: WorkStatus) {
    const sameLogin = checkpoint();
    setBusy(true);
    const result = await sendStatusChange(teamId, ticket, target).catch(() => null);
    if (!active.current) return;
    const status = result?.status;
    if ((status === 401 || status === 403) && !sameLogin()) {
      setNotice({ error: true, text: previousActionEnded });
      setBusy(false);
      return;
    }
    if (status === 401) {
      router.replace("/login");
      setBusy(false);
      return;
    }
    if (status === 204) {
      setNotice({ error: false, text: "保存しました。ボードを更新します。" });
    } else if (result?.ticket) {
      const conflict = result.status === 409 || result.ticket.workStatus !== target;
      const label = labels[result.ticket.workStatus];
      setNotice({
        error: conflict,
        text: conflict
          ? `担当者またはステータスが変わりました。現在は「${label}」です。`
          : `「${label}」に移動しました。` + releaseNotice(ticket, result.ticket, result.status),
      });
    } else if (result && [400, 403, 404].includes(result.status)) {
      setNotice({ error: true, text: "移動できません。最新の担当者・権限・表示内容を確認してください。" });
    } else {
      setNotice({ error: true, text: "移動の保存結果を確認できません。更新後のボードで現在の列を確認してください。" });
    }
    // 応答が途切れても保存済みの可能性がある。移動は再送せず、新しい一覧の反映時にだけ操作を戻す。
    void reload(status === 200 || status === 204 ? "saved" : "update", sameLogin, {
      applied: () => setBusy(false),
    });
  }

  function dropProps(target: WorkStatus, rowId?: string | null) {
    if (!source || busy || refreshingDetail || !canDropTicket(source, target, rowId)) return {};
    return {
      "data-drop": hover === target ? "active" : "allowed",
      onDragOver(event: DragEvent) {
        event.preventDefault();
        event.dataTransfer.dropEffect = "move";
        setHover(target);
      },
      onDragLeave(event: DragEvent) {
        if (event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget)) return;
        setHover(null);
      },
      onDrop(event: DragEvent) {
        event.preventDefault();
        endDrag();
        if (event.dataTransfer.getData(ticketType) !== source.id) return;
        void move(source, target);
      },
    };
  }

  return { cardProps, dropProps, notice, busy, dismiss: () => setNotice(null) };
}
