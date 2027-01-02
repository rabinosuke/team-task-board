import { createContext, useContext, useEffect, useEffectEvent, useLayoutEffect, useMemo, useRef } from "react";

import type { TeamListResponse } from "@team-task-board/board-contracts/teams";
import type { RequestsResponse } from "@team-task-board/board-contracts/requests";
import type { ArchivedTicketsResponse, BoardResponse, CompletedTicketsResponse } from "@team-task-board/board-contracts/tickets";

export const previousActionEnded = "ログイン状態の再確認に伴い、前の操作を終了しました。";

export type ListData = TeamListResponse | BoardResponse | CompletedTicketsResponse | ArchivedTicketsResponse | RequestsResponse;

// 他の操作で一覧を取り直した場合も、採用した応答で選択と案内を確定する。
export type ListChange = {
  matchesSaved?: (data: ListData) => boolean;
  applied: (matches: boolean) => void;
};

export type CheckDetail = (signal: AbortSignal) => Promise<"expired" | void>;
export type TeamAccess = {
  // 詳細から開始した一覧取得は、実際に採用した一覧の反映まで続く。
  refreshingDetail?: boolean;
  // 一覧を持つ画面だけが、詳細の再確認に先立って読取結果を通知する。
  observeList?: (receive: (data: ListData) => void) => () => void;
  reload: (reason?: "saved" | "update" | "verify", current?: () => boolean, change?: ListChange) => Promise<void>;
  checkpoint: () => () => boolean;
  register: (check: CheckDetail) => () => void;
};

export const TeamAccessContext = createContext<TeamAccess | null>(null);

export function useTeamAccess() {
  const access = useContext(TeamAccessContext);
  if (!access) throw new Error("チーム情報の確認処理が見つかりません。");
  return access;
}

// 一覧とメンバー管理で同じパネルを開くため、再確認の開始と詳細の登録を共有する。
export function useTeamChecks() {
  const generation = useRef(0);
  const detail = useRef<CheckDetail | null>(null);
  return useMemo(() => ({
    invalidate() {
      generation.current++;
    },
    checkpoint() {
      const started = generation.current;
      return () => started === generation.current;
    },
    register(check: CheckDetail) {
      detail.current = check;
      return () => {
        if (detail.current === check) detail.current = null;
      };
    },
    hasOpenDetail() {
      return detail.current !== null;
    },
    recheck(signal: AbortSignal) {
      return detail.current?.(signal);
    },
  }), []);
}

function detailSignal(signal: AbortSignal) {
  return AbortSignal.any([signal, AbortSignal.timeout(30000)]);
}

// 同時に開けるのは1つ。再表示する直前にそのパネルの権限と候補も確認する。
export function useOpenDetail(
  id: string | null, attempt: number,
  read: (signal: AbortSignal, verifying: boolean) => Promise<"expired" | void>,
  onError: () => void,
) {
  const { register, checkpoint } = useTeamAccess();
  const initial = useRef<AbortController | null>(null);
  const open = useEffectEvent((signal: AbortSignal) => read(detailSignal(signal), false));
  const fail = useEffectEvent(onError);

  useLayoutEffect(() => {
    if (!id) return;
    return register(signal => {
      initial.current?.abort();
      // 再確認時の障害は一覧側で処理し、入力を残したまま画面全体の再試行を待つ。
      return read(detailSignal(signal), true);
    });
  }, [id, read, register]);

  useEffect(() => {
    if (!id) return;
    const controller = new AbortController();
    initial.current = controller;
    const current = checkpoint();
    void open(controller.signal).then(result => {
      if (!controller.signal.aborted && current() && result === "expired") window.location.replace("/login");
    }).catch(() => {
      if (!controller.signal.aborted) fail();
    });
    return () => controller.abort();
  }, [id, attempt, checkpoint]);
}
