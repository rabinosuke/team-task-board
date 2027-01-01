import { useLayoutEffect, useRef, useState } from "react";
import { WORK_STATUS_LABELS } from "@team-task-board/board-contracts/tickets";
import { isActiveLeader, type MembershipChange, type TeamMembers } from "@team-task-board/board-contracts/members";
import { TeamName } from "@/app/teams/team-name";
import { TeamRoleBadge } from "@/app/team-role";
import TicketDetailPanel from "../board/ticket-detail-panel";
import { useLeaveWarning } from "@/app/use-leave-warning";
import MemberActions from "./member-actions";
import MemberConfirmation from "./member-confirmation";
import type { AdminContentProps } from "../team-admin-view";
import { reviewMembership, type MemberReview } from "./member-review";
import { recoverSelfChange, requestMembers } from "./members-api";

type Notice = { text: string; error: true } | { text: string; error?: false; version: number };
const card = "min-w-0 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-700 dark:bg-slate-900";
const tabStyle = "rounded-lg px-3 py-2 text-sm font-semibold aria-pressed:bg-white aria-pressed:text-sky-800 aria-pressed:shadow-sm dark:aria-pressed:bg-slate-700 dark:aria-pressed:text-sky-200";

export default function MemberDirectory({ data, refresh, apply, ready, setRecovery }: AdminContentProps<TeamMembers>) {
  const { team, members, candidates, handoffs } = data;
  const [adding, setAdding] = useState(false);
  const [search, setSearch] = useState("");
  const [target, setTarget] = useState<string | null>(null);
  const [ticketId, setTicketId] = useState<string | null>(null);
  const [change, setChange] = useState<MembershipChange | null>(null);
  // 送信後に再取得が先着しても、応答まで確定した内容を表示して選択を固定する。
  const [pending, setPending] = useState<MemberReview | null>(null);
  const busy = pending !== null;
  const review = pending ?? (change && reviewMembership(data, change));
  const [notice, setNotice] = useState<Notice | null>(null);
  const visibleNotice = notice && (notice.error || notice.version === data.version);
  const returnFocus = useRef<HTMLButtonElement | HTMLHeadingElement | null>(null);
  const flight = useRef<AbortController | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const detail = useRef<HTMLElement>(null);
  const shown = (adding ? candidates : members).filter(m => m.name.toLowerCase().includes(search.trim().toLowerCase()));
  const selected = shown.find(m => m.employeeId === target);
  const leaders = members.filter(m => m.role === "leader").length;
  const activatedLeaders = members.filter(isActiveLeader).length;
  const counts = new Map<string, number>();
  for (const row of handoffs) counts.set(row.assigneeEmployeeId, (counts.get(row.assigneeEmployeeId) ?? 0) + 1);

  useLayoutEffect(() => () => {
    flight.current?.abort();
    setRecovery(null);
  }, [setRecovery]);
  useLayoutEffect(() => {
    if (ready && !busy) setRecovery(null);
  }, [ready, busy, setRecovery]);
  useLeaveWarning(busy);
  // 権限の再確認中にダイアログが外れても、一覧が表示されるまで操作元を保持する。
  useLayoutEffect(() => {
    if (!ready || change || ticketId || !returnFocus.current) return;
    const previous = returnFocus.current;
    returnFocus.current = null;
    if (!notice && previous.isConnected && !previous.matches(":disabled")) previous.focus();
    else heading.current?.focus();
  }, [ready, change, ticketId, notice]);

  if (change && !review && !busy) {
    setChange(null);
    setNotice({ error: true, text: "一覧が変わりました。対象者と変更内容をもう一度確認してください。" });
  }

  function confirm(action: MembershipChange["action"], button: HTMLButtonElement) {
    if (!selected || flight.current) return;
    returnFocus.current = button;
    setChange({ action, employeeId: selected.employeeId, version: data.version, expectedViewerEmployeeId: team.viewerEmployeeId });
    setNotice(null);
  }

  function openTicket(id: string, button: HTMLButtonElement) {
    returnFocus.current = button;
    setNotice(null);
    setTicketId(id);
  }

  function chooseTab(next: boolean) {
    if (next === adding) return;
    setAdding(next);
    setTarget(null);
    setSearch("");
    setNotice(null);
  }

  function select(employeeId: string) {
    setTarget(employeeId);
    setNotice(null);
    requestAnimationFrame(() => detail.current?.focus());
  }

  async function save() {
    if (!ready || !change || !review || flight.current) return;
    const controller = new AbortController();
    flight.current = controller;
    returnFocus.current = heading.current;
    setPending(review);
    const { action } = change;
    const selfChange = change.employeeId === team.viewerEmployeeId && (action === "demote" || action === "remove");
    if (selfChange) {
      setRecovery(signal => recoverSelfChange(team.teamId, team.viewerEmployeeId, action, signal));
    }
    try {
      const result = await requestMembers(team.teamId, controller.signal, change);
      if (controller.signal.aborted) return;
      // 保存中に別タブでログインし直すことがある。204でも最新の本人・所属を確認してから移動する。
      if ((result.status === 204 && selfChange) || result.status === 401 || result.status === 403 || result.status === 404) {
        refresh();
        return;
      }
      if (result.status === 400 || result.status === 409) {
        setNotice({ error: true, text: result.message });
        refresh();
        return;
      }
      if (result.status === 200) apply(result.data);
      else refresh();
      if (change.action === "add" || change.action === "remove") setSearch("");
      setAdding(false);
      setTarget(change.action === "remove" ? null : change.employeeId);
      setNotice({ text: review.success, version: change.version + 1 });
    } catch {
      if (!controller.signal.aborted) {
        setNotice({ error: true, text: "保存結果を確認できません。最新の一覧を確認してください。" });
        refresh();
      }
    } finally {
      if (!controller.signal.aborted) {
        flight.current = null;
        setPending(null);
        setChange(null);
      }
    }
  }

  const settings = `/teams/${team.teamId}/settings`;
  return (
    <main className="mx-auto w-full max-w-6xl px-4 py-6 text-slate-900 sm:px-6 sm:py-9 dark:text-slate-100">
      <a href={busy ? undefined : settings} aria-disabled={busy} className="text-sm hover:underline">← チーム設定に戻る</a>
      <header className="my-6 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 ref={heading} tabIndex={-1} className="text-2xl font-bold tracking-tight outline-none">メンバー管理</h1>
          <p className="mt-2 text-sm wrap-anywhere text-slate-600 dark:text-slate-300">
            <TeamName name={team.name} />　{members.length}人・リーダー {leaders}人
            {activatedLeaders !== leaders && <span>（利用開始済み{activatedLeaders}人）</span>}
          </p>
        </div>
        <button type="button" onClick={refresh} disabled={busy} className="rounded-lg border border-slate-300 px-3 py-2 text-sm font-medium hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-800">一覧を更新</button>
      </header>
      {visibleNotice && <p role={notice.error ? "alert" : "status"} className={"mb-4 rounded-xl p-4 text-sm wrap-anywhere " +
        (notice.error ? "bg-amber-50 text-amber-950 dark:bg-amber-950 dark:text-amber-100" : "bg-emerald-50 text-emerald-950 dark:bg-emerald-950 dark:text-emerald-100")}>{notice.text}</p>}
      <div inert={busy} className="grid items-start gap-5 md:grid-cols-[minmax(0,5fr)_minmax(0,6fr)]">
        <section className={card} aria-label="社員一覧">
          <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 dark:bg-slate-800">
            <button type="button" aria-pressed={!adding} className={tabStyle} onClick={() => chooseTab(false)}>在籍メンバー</button>
            <button type="button" aria-pressed={adding} className={tabStyle} onClick={() => chooseTab(true)}>メンバーを追加</button>
          </div>
          <label className="mt-5 block text-sm font-medium">氏名で検索
            <input type="search" value={search} onChange={event => { setSearch(event.target.value); setTarget(null); }}
              className="mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-base dark:border-slate-600 dark:bg-slate-900" />
          </label>
          <p className="my-3 text-sm text-slate-600 dark:text-slate-300">{adding ? "追加候補" : "在籍中"}　{shown.length}人</p>
          {shown.length === 0 && <p className="py-6 text-center text-sm">{search ? "該当する社員はいません。" : "追加できる社員はいません。"}</p>}
          <ul className="max-h-[50vh] space-y-1 overflow-y-auto">
            {shown.map(row => (
              <li key={row.employeeId}>
                <button type="button" aria-pressed={selected?.employeeId === row.employeeId} onClick={() => select(row.employeeId)}
                  className="flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border border-transparent px-3 py-3 text-left hover:bg-slate-100 aria-pressed:border-sky-500 aria-pressed:bg-sky-50 dark:hover:bg-slate-800 dark:aria-pressed:bg-sky-950">
                  <span className="min-w-0 flex-1 basis-24 font-medium wrap-anywhere">{row.name}
                    {row.employeeId === team.viewerEmployeeId && <span className="ml-2 text-xs">自分</span>}
                  </span>
                  {"role" in row ? <>
                    {!row.isActivated && <span className="text-xs">利用開始前</span>}
                    {counts.has(row.employeeId) && <span className="text-xs text-amber-800 dark:text-amber-300">担当 {counts.get(row.employeeId)}件</span>}
                    <TeamRoleBadge role={row.role} />
                  </> : <span className="text-xs">{row.returning ? "再加入" : "未加入"}</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
        <section ref={detail} tabIndex={-1} aria-label="選択中の社員" className={card + " scroll-mt-4 outline-none md:sticky md:top-6"}>
          {!selected ? <>
            <h2 className="font-bold">{adding ? "社員を追加" : "メンバーの確認"}</h2>
            <p className="mt-2 text-sm leading-6 text-slate-600 dark:text-slate-300">{adding
              ? "同じ会社の登録済み社員から追加する人を選んでください。"
              : "メンバーを選ぶと、役割の変更や個別権限の確認ができます。リーダーを交代する場合は、先に後任をリーダーにしてください。"}</p>
          </> : "role" in selected ? (
            <MemberActions data={data} member={selected} confirm={confirm} openTicket={openTicket} />
          ) : <>
            <h2 className="text-lg font-bold wrap-anywhere">{selected.name}</h2>
            <p className="my-4 text-sm leading-6">{selected.returning
              ? "再加入すると一般メンバーに戻り、以前の個別権限はリセットされます。"
              : "一般メンバーとして追加します。個別権限はチーム設定から付与できます。"}</p>
            <button type="button" onClick={event => confirm("add", event.currentTarget)}
              className="block max-w-1/2 rounded-lg bg-sky-700 px-2 py-2.5 md:ml-auto md:px-4 text-sm font-semibold text-white hover:bg-sky-800">チームに追加</button>
          </>}
        </section>
      </div>
      {ready && change && review && <MemberConfirmation review={review} removing={change.action === "remove"}
        busy={busy} cancel={() => setChange(null)} submit={save} />}
      {ticketId && <TicketDetailPanel key={ticketId} ticketId={ticketId} teamId={team.teamId}
        viewerEmployeeId={team.viewerEmployeeId} statusLabels={WORK_STATUS_LABELS} filter="all"
        visible={ready} onClose={() => { setTicketId(null); refresh(); }} />}
    </main>
  );
}
