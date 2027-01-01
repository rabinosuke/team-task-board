import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { BOARD_SORT_ORDERS, isBoardSortOrder, type BoardSortOrder } from "@team-task-board/board-contracts/tickets";
import { saveBoardSort } from "../../my-teams";
import { previousActionEnded, useTeamAccess, type ListData } from "../../team-access";

const labels: Record<BoardSortOrder, string> = {
  newest_first: "作成日時の新しい順",
  oldest_first: "作成日時の古い順",
  due_soonest: "期限の早い順",
};

type Props = {
  teamId: string;
  viewerEmployeeId: string;
  sortOrder: BoardSortOrder;
  disabled: boolean;
};

type Notice = { error: true; text: string } | { error: false; text: string; order: BoardSortOrder };

function savedOrder(data: ListData, teamId: string, viewerEmployeeId: string) {
  if (!("sortOrder" in data) || data.team.teamId.toLowerCase() !== teamId.toLowerCase() ||
      data.team.viewerEmployeeId.toLowerCase() !== viewerEmployeeId.toLowerCase()) return null;
  return data.sortOrder;
}

export default function BoardSort({ teamId, viewerEmployeeId, sortOrder, disabled }: Props) {
  const { checkpoint, reload, observeList } = useTeamAccess();
  const flight = useRef<{
    controller: AbortController;
    target: BoardSortOrder;
    observed: BoardSortOrder;
    superseded: boolean;
  } | null>(null);
  const [pending, setPending] = useState<BoardSortOrder | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);

  useLayoutEffect(() => () => {
    flight.current?.controller.abort();
    flight.current = null;
    setPending(null);
    setNotice(null);
  }, []);

  // 保存前の値を再度読んだだけなら待つ。別の変更を一度確認したら同じ値に戻っても成功を復活させない。
  useLayoutEffect(() => observeList?.(board => {
    const order = savedOrder(board, teamId, viewerEmployeeId);
    if (!order) return;
    const request = flight.current;
    if (request && request.observed !== order) {
      request.observed = order;
      if (request.target !== order) request.superseded = true;
    }
    setNotice(previous => previous && !previous.error && previous.order !== order ? null : previous);
  }), [observeList, teamId, viewerEmployeeId]);

  useEffect(() => {
    if (!notice || notice.error) return;
    const timer = window.setTimeout(() => setNotice(null), 3500);
    return () => window.clearTimeout(timer);
  }, [notice]);

  async function change(next: string) {
    if (flight.current || pending || disabled || !isBoardSortOrder(next) || next === sortOrder) return;
    const current = checkpoint();
    const request = { controller: new AbortController(), target: next, observed: sortOrder, superseded: false };
    flight.current = request;
    setPending(next);
    setNotice(null);
    const status = await saveBoardSort(teamId, {
      expectedViewerEmployeeId: viewerEmployeeId, expectedSortOrder: sortOrder, sortOrder: next,
    }, request.controller.signal);
    if (flight.current !== request) return;

    function finish(result: Notice | null) {
      if (flight.current !== request) return;
      flight.current = null;
      setPending(null);
      setNotice(result);
    }

    const denied = status === 401 || status === 403 || status === 404;
    if (denied && !current()) {
      finish({ error: true, text: previousActionEnded });
      return;
    }

    const matches = (board: ListData) => savedOrder(board, teamId, viewerEmployeeId) === next;

    // 最初のGETが中断されても、後続の取得または手動再試行でボードが確定するまで待つ。
    void reload(denied ? "verify" : "update", current, {
      matchesSaved: status === 204 && !request.superseded ? matches : undefined,
      applied(confirmed) {
        if (status === 204) {
          finish(confirmed
            ? { error: false, order: next, text: "並び順を保存しました。" } : null);
          return;
        }
        const text = denied ? "並び順を変更できませんでした。ログイン状態と所属を確認してください。"
          : status === 409 ? "別の画面で並び順が変更されました。現在の設定を確認してください。"
          : status === 400 ? "並び順を変更できませんでした。"
          : `「${labels[next]}」の保存結果が不明です。現在の設定を確認してください。`;
        finish({ error: true, text });
      },
    });
  }

  return (
    <>
      <label className="flex max-w-full flex-wrap items-center gap-2 text-sm font-medium">
        並び順
        <select
          value={sortOrder}
          disabled={!!pending || disabled}
          onChange={event => void change(event.target.value)}
          className="min-w-0 max-w-full cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-2 disabled:cursor-wait disabled:opacity-60 dark:border-slate-600 dark:bg-slate-900"
        >
          {BOARD_SORT_ORDERS.map(order => <option key={order} value={order}>{labels[order]}</option>)}
        </select>
      </label>
      {pending && <p className="w-full text-sm" role="status">「{labels[pending]}」を反映中…</p>}
      {!pending && notice && (
        <p className="w-full text-sm" role={notice.error ? "alert" : "status"}>
          {notice.text}
          {notice.error && <button type="button" className="ml-2 underline" onClick={() => setNotice(null)}>閉じる</button>}
        </p>
      )}
    </>
  );
}
