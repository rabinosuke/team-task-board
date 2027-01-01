import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { TeamCreation } from "@team-task-board/board-contracts/teams";
import { listenForLogin } from "@/lib/login-change";
import { discardCreationNotice, prepareCreationNotice } from "../creation-notice";
import { fetchMyTeams } from "../my-teams";
import { postTeam, type Outcome } from "./create-team-api";

type Access = "checking" | "ready" | "waiting" | "failed" | "forbidden" | "unavailable" | "review";
type Result = Outcome | { status: "reviewOnly"; name: string };
type Submission = Result | { status: "editing" | "saving" };
type Destination = "/login" | "/" | `/teams/${string}/board` | "review";
type Flight = { controller: AbortController; rechecked: boolean };

export function useTeamCreation() {
  const [viewer, setViewer] = useState<string | null>(null);
  const [access, setAccess] = useState<Access>("checking");
  const [checkingLogin, setCheckingLogin] = useState(false);
  const [submission, setSubmission] = useState<Submission>({ status: "editing" });
  const [destination, setDestination] = useState<Destination | null>(null);
  const [actionsBlocked, setActionsBlocked] = useState(false);
  const check = useRef<AbortController | null>(null);
  const flight = useRef<Flight | null>(null);
  const outcome = useRef<Result | null>(null);
  const currentIds = useRef(new Set<string>());
  const previousIds = useRef(new Set<string>());
  const actionTimer = useRef<number | null>(null);
  const refresh = useRef<(reason?: "expired" | "denied") => void>(() => {});

  const resetActionBlock = useCallback(() => {
    if (actionTimer.current !== null) window.clearTimeout(actionTimer.current);
    actionTimer.current = null;
    setActionsBlocked(false);
  }, []);

  useLayoutEffect(() => {
    let owner: string | null = null;
    function clear() {
      flight.current?.controller.abort();
      flight.current = null;
      outcome.current = null;
      previousIds.current = new Set();
      resetActionBlock();
      owner = null;
      setSubmission({ status: "editing" });
      setViewer(null);
    }
    function hide() {
      check.current?.abort();
      check.current = null;
      setAccess("checking");
    }
    async function verify() {
      hide();
      if (flight.current) flight.current.rechecked = true;
      if (document.hidden) return;
      const controller = new AbortController();
      check.current = controller;
      const startedWith = outcome.current;
      try {
        const current = await fetchMyTeams(controller.signal);
        if (controller.signal.aborted) return;
        if (!current) {
          discardCreationNotice();
          clear();
          setDestination("/login");
          return;
        }
        const id = current.viewerEmployeeId.toLowerCase();
        if (owner !== id) {
          if (owner) discardCreationNotice();
          clear();
        }
        setCheckingLogin(false);
        currentIds.current = new Set(current.teams.map(team => team.teamId.toLowerCase()));
        const result = outcome.current;
        if (result?.status === "saved") {
          // 先に始まった一覧取得には新チームがまだ含まれないことがある。
          if (startedWith !== result) return void verify();
          const joined = currentIds.current.has(result.teamId);
          clear();
          if (joined) setDestination(`/teams/${result.teamId}/board`);
          else setAccess("unavailable");
          return;
        }
        if (result?.status === "reviewOnly") {
          setAccess("review");
          return;
        }
        if (!current.permissions.canCreateTeam) {
          // 作成権限を失っても、同じ本人が確定したチームの所属は有効。
          if (flight.current) setAccess("waiting");
          else if (result?.status === "uncertain") setAccess("review");
          else {
            clear();
            setAccess("forbidden");
          }
          return;
        }
        owner = id;
        setViewer(id);
        setAccess("ready");
      } catch {
        if (!controller.signal.aborted) setAccess("failed");
      } finally {
        if (check.current === controller) check.current = null;
      }
    }
    function discard() {
      hide();
      clear();
      setDestination(null);
    }
    function restore(event: PageTransitionEvent) {
      if (event.persisted) void verify();
    }
    refresh.current = reason => {
      if (reason) {
        // 古い拒否で本人確認を止めない。確認が先に済んだ場合も古い入力は使わない。
        const rechecked = flight.current?.rechecked;
        clear();
        if (check.current) return;
        if (reason === "expired" && !rechecked) {
          setDestination("/login");
          return;
        }
      }
      void verify();
    };
    const unsubscribe = listenForLogin(() => {
      setCheckingLogin(true);
      void verify();
    });
    document.addEventListener("visibilitychange", verify);
    window.addEventListener("focus", verify);
    window.addEventListener("pagehide", discard);
    window.addEventListener("pageshow", restore);
    void verify();
    return () => {
      discard();
      unsubscribe();
      document.removeEventListener("visibilitychange", verify);
      window.removeEventListener("focus", verify);
      window.removeEventListener("pagehide", discard);
      window.removeEventListener("pageshow", restore);
    };
  }, [resetActionBlock]);

  async function save(input: TeamCreation) {
    if (flight.current || check.current || access !== "ready" || destination ||
      input.expectedViewerEmployeeId !== viewer) return;
    const previous = outcome.current;
    if (actionTimer.current !== null) return;
    if (previous && (previous.status !== "uncertain" || previous.input !== input)) return;
    if (!previous) previousIds.current = currentIds.current;

    // 初回も再送も、同じ位置に現れる次の操作が連打を拾わないようにする。
    setActionsBlocked(true);
    actionTimer.current = window.setTimeout(resetActionBlock, 500);
    const controller = new AbortController();
    flight.current = { controller, rechecked: false };
    setSubmission({ status: "saving" });
    const response = await postTeam(input, controller.signal);
    if (controller.signal.aborted) return;
    if (response.status === "expired") return refresh.current("expired");
    let result: Result;
    if (response.status === "denied") {
      if (previous?.status !== "uncertain") return refresh.current("denied");
      // 再送の拒否では初回の成否は分からない。操作IDを捨て、本人の一覧比較だけを残す。
      result = { status: "reviewOnly", name: previous.input.name };
    } else {
      result = response;
    }
    flight.current = null;
    outcome.current = result;
    setSubmission(result);
    if (!check.current && !document.hidden) refresh.current();
  }

  function edit() {
    if (outcome.current?.status !== "invalid") return;
    // 入力拒否後に名前が修正されたら、新しい操作としてすぐに送信できる。
    resetActionBlock();
    outcome.current = null;
    setSubmission({ status: "editing" });
  }
  const reviewName = submission.status === "uncertain" ? submission.input.name
    : submission.status === "reviewOnly" ? submission.name : null;
  const canReview = !!reviewName && !!viewer && !checkingLogin;
  const cancel = useCallback(() => {
    if (flight.current || check.current || destination || document.hidden) return;
    if (access !== "ready" && access !== "review" && access !== "failed") return;
    if (canReview) {
      prepareCreationNotice({ viewer, name: reviewName, previousIds: previousIds.current });
      setDestination("review");
    } else if (access === "failed") {
      // 下書きがあるときはブラウザの離脱確認を有効にしたまま移動する。
      window.location.replace("/");
    } else {
      setDestination("/");
    }
  }, [access, canReview, destination, reviewName, viewer]);

  useLayoutEffect(() => {
    if (destination || submission.status === "saving") return;
    if (access !== "ready" && !(canReview && (access === "review" || access === "failed"))) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.isComposing || event.repeat || event.defaultPrevented) return;
      event.preventDefault();
      cancel();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [access, canReview, cancel, destination, submission.status]);

  useEffect(() => {
    // 一覧を同じ文書で開く。通信障害で文書が開き直されてもよい通常の移動と区別する。
    if (destination === "review") window.history.replaceState(null, "", "/");
    else if (destination) window.location.replace(destination);
  }, [destination]);

  return {
    viewer, access, submission, checkingLogin, actionsBlocked, edit, save, cancel,
    destination, canReview,
    retry: () => refresh.current(),
  };
}
