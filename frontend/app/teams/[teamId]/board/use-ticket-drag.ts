import { useEffect, useLayoutEffect, useRef, useState, useTransition, type DragEvent } from "react";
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
  const { reload, checkpoint } = useTeamAccess();
  const active = useRef(false);
  useLayoutEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  const [source, setSource] = useState<BoardTicket | null>(null);
  const [hover, setHover] = useState<WorkStatus | null>(null);
  const [saving, setSaving] = useState(false);
  const [refreshing, startTransition] = useTransition();
  const [notice, setNotice] = useState<Notice | null>(null);
  const busy = saving || refreshing;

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
      draggable: ticket.canChangeStatus && !busy,
      onDragStart(event: DragEvent) {
        if (!ticket.canChangeStatus || busy) {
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
    setSaving(true);
    try {
      const result = await sendStatusChange(teamId, ticket, target);
      if (!active.current) return;
      if ((result.status === 401 || result.status === 403) && !sameLogin()) {
        setNotice({ error: true, text: previousActionEnded });
        return;
      }
      if (result.status === 401) {
        router.replace("/login");
        return;
      }
      if (result.status === 204) {
        setNotice({ error: false, text: "保存しました。ボードを更新します。" });
      } else if (result.ticket) {
        const conflict = result.status === 409 || result.ticket.workStatus !== target;
        const label = labels[result.ticket.workStatus];
        setNotice({
          error: conflict,
          text: conflict
            ? `担当者またはステータスが変わりました。現在は「${label}」です。`
            : `「${label}」に移動しました。` + releaseNotice(ticket, result.ticket, result.status),
        });
      } else if ([400, 403, 404].includes(result.status)) {
        setNotice({ error: true, text: "移動できません。最新の担当者・権限・表示内容を確認してください。" });
      } else {
        throw new Error("保存結果が不明です。");
      }
      startTransition(() => reload(result.status === 200 || result.status === 204 ? "saved" : "update"));
    } catch {
      setNotice({ error: true, text: "保存結果を確認できません。再度移動する前にボードを再読み込みしてください。" });
    } finally {
      setSaving(false);
    }
  }

  function dropProps(target: WorkStatus, rowId?: string | null) {
    if (!source || busy || !canDropTicket(source, target, rowId)) return {};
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
