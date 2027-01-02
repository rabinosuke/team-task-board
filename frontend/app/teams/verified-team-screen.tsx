"use client";

import { useCallback, useMemo, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import { RequestError } from "../request-error";
import { CheckingTeamAccess } from "../use-team-dialog";
import { useTeamEvents } from "../use-team-events";
import TeamNotFound from "./[teamId]/not-found";
import { TeamAccessContext, useTeamChecks, type TeamAccess, type ListChange, type ListData } from "./team-access";

type Props<T> = {
  load: (signal: AbortSignal) => Promise<T | "not-found" | null>;
  children: (data: T) => ReactNode;
  reviewing?: boolean;
};

type Phase = "checking" | "ready" | "failed" | "not-found";
type Reason = "verify" | "update" | "saved" | "retry";

// 本人や役割の変更時は子のキーも切り替わる。旧パネルの再確認は同じ画面に限る。
function screenKey(data: ListData) {
  if ("viewerEmployeeId" in data) return data.viewerEmployeeId;
  const { teamId, viewerEmployeeId, role } = data.team;
  // 承認可否だけが変わった場合も本人の申請はそのまま再確認する。
  return [teamId, viewerEmployeeId, role].join("/");
}

// 自動再取得が失敗したら操作を止める。文書を開き直すと入力や結果確認の案内を失う。
export default function VerifiedTeamScreen<T extends ListData>({ load, children, reviewing }: Props<T>) {
  const [data, setData] = useState<T | null>(null);
  const [phase, setPhase] = useState<Phase>("checking");
  const [refreshingDetail, setRefreshingDetail] = useState(false);
  const [saved, setSaved] = useState(false);
  // 他の保存が同時に確定した場合も、その確認済みの案内を消さない。
  const [changeSaved, setChangeSaved] = useState(false);
  // 並び順とドラッグは同時に保存できる。取得の中断時も両方の完了処理を残す。
  const pending = useRef<ListChange[]>([]);
  const observers = useRef(new Set<(data: ListData) => void>());
  const active = useRef(false);
  const request = useRef<AbortController | null>(null);
  const failed = useRef(false);
  const verifying = useRef(false);
  const loginPending = useRef(false);
  const checks = useTeamChecks();
  const displayed = useRef<string | null>(null);

  const read = useCallback(async (reason: Reason, recheckDetail = false) => {
    if (!active.current) return;
    // 別タブのログイン後は、前の保存が遅れて確定しても本人が分かるまで案内を出さない。
    if (reason === "saved" && !loginPending.current) setSaved(true);
    const verify = reason === "verify" || reason === "retry" || recheckDetail ||
      (pending.current.length > 0 && checks.hasOpenDetail());
    if (verify) checks.invalidate();
    if (failed.current && reason !== "retry") return;
    if (reason === "retry" && request.current) return;

    if (checks.hasOpenDetail()) setRefreshingDetail(true);
    request.current?.abort();
    const controller = new AbortController();
    const { signal } = controller;
    request.current = controller;
    failed.current = false;
    // 保存成功が再確認に追いついた場合も、新しい一覧と詳細がそろうまで隠す。
    if (verify) {
      verifying.current = true;
      setPhase("checking");
    }
    try {
      const next = await load(signal);
      if (signal.aborted) return;
      if (next === "not-found") {
        displayed.current = null;
        setData(null);
        setPhase("not-found");
      } else {
        // 詳細の確認に失敗しても、一覧で判明した変更は取り消さない。
        if (next) {
          for (const receive of observers.current) receive(next);
          for (const change of pending.current) {
            if (change.matchesSaved && !change.matchesSaved(next)) change.matchesSaved = undefined;
          }
          if (!pending.current.some(change => change.matchesSaved)) setChangeSaved(false);
        }
        // 一覧の取得中に開いた詳細も、操作を戻す前に再確認する。
        if (next && pending.current.length > 0 && !verifying.current && checks.hasOpenDetail()) {
          checks.invalidate();
          verifying.current = true;
          setPhase("checking");
        }
        const sameScreen = verifying.current && next && displayed.current === screenKey(next);
        const expired = sameScreen ? await checks.recheck(signal) : undefined;
        if (signal.aborted) return;
        if (next === null || expired === "expired") {
          displayed.current = null;
          setData(null);
          window.location.replace("/login");
          return;
        }
        displayed.current = screenKey(next);
        setData(next);
        setPhase("ready");
        for (const change of pending.current) change.applied(!!change.matchesSaved);
      }
      pending.current = [];
      setRefreshingDetail(false);
      setChangeSaved(false);
      verifying.current = false;
      loginPending.current = false;
      setSaved(false);
    } catch {
      if (signal.aborted) return;
      failed.current = true;
      setPhase("failed");
    } finally {
      if (request.current === controller) request.current = null;
    }
  }, [load, checks]);

  function start() {
    active.current = true;
    void read("verify");
  }
  useTeamEvents({
    start,
    restore: start,
    verify: () => void read("verify"),
    login() {
      loginPending.current = true;
      setChangeSaved(false);
      setSaved(false);
      void read("verify");
    },
    discard() {
      active.current = false;
      checks.invalidate();
      request.current?.abort();
      request.current = null;
      displayed.current = null;
      pending.current = [];
      setRefreshingDetail(false);
      setChangeSaved(false);
      failed.current = false;
      verifying.current = false;
      loginPending.current = false;
      setData(null);
      setSaved(false);
      setPhase("checking");
    },
  });

  const access = useMemo<TeamAccess>(() => ({
    refreshingDetail,
    observeList(receive) {
      observers.current.add(receive);
      return () => { observers.current.delete(receive); };
    },
    // 保存の応答より新しい権限をすでに確認していたら、詳細も読み直す。
    reload(reason = "update", current, change) {
      if (change && active.current) {
        pending.current.push({ ...change });
        if (change.matchesSaved && !loginPending.current) setChangeSaved(true);
      }
      return read(reason, current && !current());
    },
    checkpoint: checks.checkpoint,
    register: checks.register,
  }), [read, checks, refreshingDetail]);

  const hidden = phase !== "ready";
  return (
    <>
      {phase === "checking" && (
        <p role="status" className="p-6">最新の情報を読み込み中…
          {reviewing && !data && <Link href="/" prefetch={false} className="underline" onClick={event => {
            event.preventDefault();
            if (event.detail <= 1) void read("verify");
          }}>移動先を開く</Link>}
        </p>
      )}
      {phase === "failed" && <RequestError saved={saved || changeSaved} retry={() => void read("retry")} />}
      {phase === "not-found" && <TeamNotFound />}
      {data && (
        <TeamAccessContext value={access}>
          <CheckingTeamAccess value={hidden}>
            <div hidden={hidden} inert={hidden}>{children(data)}</div>
          </CheckingTeamAccess>
        </TeamAccessContext>
      )}
    </>
  );
}
