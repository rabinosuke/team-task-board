"use client";

import { useLayoutEffect, useRef, useState } from "react";
import {
  canInvite, invitationLabels, sameInvitation, type InvitationDirectory, type InvitationEmployee,
} from "@team-task-board/contracts/invitations";
import DirectoryPage, { type DirectoryControls } from "../directory-page";
import { directoryMessages } from "../directory-save";
import { employeeCodeLabel } from "../employee-label";
import { loadInvitations, sendInvitation } from "./invitation-api";
import InvitationConfirmation from "./invitation-confirmation";
import InvitationList from "./invitation-list";

type Notice =
  | { stage: "invited"; target: InvitationEmployee; before: InvitationEmployee }
  | { stage: "inviteChanged" | "inviteUnknown"; target: InvitationEmployee };

function Invitations({ data, ready, busy, savedStage, openerRef, flightRef, report, refresh }: DirectoryControls<InvitationDirectory>) {
  const [target, setTarget] = useState<InvitationEmployee | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [closedForCode, setClosedForCode] = useState<string | null>(null);
  const cancelled = useRef(false);
  const [listVersion, setListVersion] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const current = data.employees.find(row => row.employeeId === target?.employeeId);
  const result = data.employees.find(row => row.employeeId === notice?.target.employeeId);

  if (ready && !busy && target && (!current || !sameInvitation(target, current))) {
    setTarget(null);
    setClosedForCode(target.employeeCode);
  }

  if (notice?.stage === "invited") {
    // POSTの後の取得が済むまでは、送信前のままの行だけは判断を保留する。
    // 先に利用開始などを確認できた場合は、取得失敗時の案内にも成功を残さない。
    const pending = !ready && result && sameInvitation(notice.before, result);
    if (!pending && (!result || !sameInvitation(notice.target, result))) setNotice(null);
  }
  useLayoutEffect(() => {
    if (savedStage === "invited" && !notice) report(null);
  }, [savedStage, notice, report]);

  useLayoutEffect(() => {
    if (!ready || target || !openerRef.current) return;
    const opener = openerRef.current;
    openerRef.current = null;
    if (cancelled.current && opener.isConnected) opener.focus();
    else heading.current?.focus();
    cancelled.current = false;
  }, [ready, target, openerRef]);

  async function send() {
    if (!ready || flightRef.current || !target || !current || !canInvite(current) || !sameInvitation(target, current)) return;
    const controller = new AbortController();
    flightRef.current = controller;
    setNotice(null);
    report("inviting");
    const response = await sendInvitation({ expectedViewerEmployeeId: data.viewerEmployeeId, target }, controller.signal);
    if (controller.signal.aborted) return;
    if (response === "login" || response === "forbidden") return refresh(response);
    flightRef.current = null;
    setTarget(null);
    if (response === "inviteUnknown") setListVersion(version => version + 1);
    const next: Notice = typeof response === "object"
      ? { stage: "invited", before: target,
        target: { ...target, status: "invited", expired: false, invitedAt: response.invitedAt } }
      : { stage: response, target };
    setNotice(next);
    report(next.stage, true);
    refresh();
  }

  return (
    <>
      <a href={busy ? undefined : "/employees"} aria-disabled={busy}
        className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:underline dark:text-slate-300">
        <span aria-hidden="true">←</span>社員管理に戻る
      </a>
      <header className="my-6 sm:my-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 ref={heading} tabIndex={-1} className="text-2xl font-bold outline-none sm:text-3xl">招待管理</h1>
          <button type="button" disabled={busy} onClick={() => {
            setClosedForCode(null);
            if (notice?.stage !== "inviteUnknown") { setNotice(null); report(null); }
            refresh();
          }} className="cursor-pointer rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-semibold hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900">
            一覧を更新
          </button>
        </div>
        <p className="mt-3 text-sm leading-6 text-slate-600 dark:text-slate-300">登録メールアドレスに初回パスワード設定用のリンクを送ります。期限が切れた場合は再発行できます。</p>
      </header>
      {ready && closedForCode !== null && <div role="status"
        className="mb-5 rounded-xl bg-amber-50 px-4 py-3 text-sm leading-6 text-amber-900 dark:bg-amber-950 dark:text-amber-200">
        <p className="font-semibold wrap-anywhere">確認していた社員ID　<bdi>{employeeCodeLabel(closedForCode)}</bdi></p>
        <p>社員情報または招待状況が変わったため、確認画面を閉じました。</p>
      </div>}
      {ready && notice && <div role="status" className={"mb-5 rounded-xl px-4 py-3 text-sm leading-6 " +
        (notice.stage === "invited" ? "bg-emerald-50 text-emerald-900 dark:bg-emerald-950 dark:text-emerald-200" :
          "bg-amber-50 text-amber-900 dark:bg-amber-950 dark:text-amber-200")}>
        {closedForCode !== null && <p className="text-xs font-semibold">前回の送信結果</p>}
        <p className="font-semibold">{directoryMessages[notice.stage]}</p>
        <p className="wrap-anywhere">社員ID　<bdi>{employeeCodeLabel(notice.target.employeeCode)}</bdi>　現在の状況{"　"}
          {result ? invitationLabels[result.status] + (result.expired ? "（期限切れ）" : "") : "対象が見つかりません"}</p>
      </div>}
      <InvitationList key={listVersion} employees={data.employees} open={(row, button) => {
        if (!ready || target || flightRef.current) return;
        openerRef.current = button;
        setClosedForCode(null);
        setTarget(row);
      }} />
      {ready && target && <InvitationConfirmation row={target} busy={busy} send={send}
        close={() => {
          if (flightRef.current) return;
          cancelled.current = true;
          setTarget(null);
        }} />}
    </>
  );
}

export default function InvitationsPage() {
  return <DirectoryPage title="招待管理" load={loadInvitations} content={Invitations} />;
}
