import { useLayoutEffect, useRef, useState } from "react";
import { grantMessages, grantResult } from "./grant-result";
import { employeeCodeLabel, employeeNameLabel } from "./employee-label";
import { directoryMessages } from "./directory-save";
import EmployeeCsvImport from "./employee-csv-import";
import EmployeeRegistration from "./employee-registration";
import { saveGrant, type Directory, type EmployeeRow } from "./employees-api";
import EmployeeList from "./employee-list";
import GrantConfirmation from "./grant-confirmation";
import type { DirectoryControls } from "./directory-page";

type Props = DirectoryControls<Directory>;
type Notice = { warning: string } | { uncertain: string } | { changed: EmployeeRow }
  | { csvCodes: Set<string> }
  | { registered: Pick<EmployeeRow, "employeeCode" | "name">; replayed: boolean };
const conflict = "社員情報または権限が変わりました。最新の一覧を確認してください。";

export default function EmployeeDirectory({ data, ready, busy, openerRef, flightRef, report, refresh }: Props) {
  const [adding, setAdding] = useState<"manual" | "csv" | null>(null);
  const [listVersion, setListVersion] = useState(0);
  const [target, setTarget] = useState<EmployeeRow | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const selected = data.employees.find(row => row.employeeId === target?.employeeId);
  const changed = notice && "changed" in notice ? notice.changed : null;
  const saved = changed && data.employees.find(row => row.employeeId === changed.employeeId &&
    row.canCreateTeam !== changed.canCreateTeam);
  const registration = notice && "registered" in notice ? notice : null;
  const added = registration && data.employees.find(row => row.employeeCode === registration.registered.employeeCode &&
    row.name === registration.registered.name);
  const uncertain = notice && "uncertain" in notice ? notice.uncertain : null;
  const found = uncertain && data.employees.some(row => row.employeeCode === uncertain);
  const csvCodes = notice && "csvCodes" in notice ? notice.csvCodes : null;
  const matches = csvCodes && data.employees.filter(row => csvCodes.has(row.employeeCode)).length;
  const warning = notice && "warning" in notice ? notice.warning : null;

  // 保存後に別の変更が確認できたら、再び同じ状態になっても前の成功案内を復活させない。
  if (ready && changed && !saved) setNotice({ warning: conflict });

  // 確認中に別の管理者が変更したら、表示していた操作を逆向きに読み替えない。
  if (ready && target && !busy && (target.canCreateTeam !== selected?.canCreateTeam ||
      target.name !== selected?.name || target.employeeCode !== selected?.employeeCode)) {
    setTarget(null);
    setNotice({ warning: conflict });
  }

  useLayoutEffect(() => {
    if (!ready || adding || target || !openerRef.current) return;
    const button = openerRef.current;
    openerRef.current = null;
    if (!notice && button.isConnected) button.focus();
    else heading.current?.focus();
  }, [ready, adding, target, notice, openerRef]);

  function openRegistration(button: HTMLButtonElement, mode: "manual" | "csv") {
    if (!ready || flightRef.current || target || adding) return;
    openerRef.current = button;
    setNotice(null);
    report(null);
    setAdding(mode);
  }

  async function submit() {
    if (!target || !ready || flightRef.current) return;
    const controller = new AbortController();
    flightRef.current = controller;
    report("saving");
    let status = 0;
    try {
      status = await saveGrant({
        expectedViewerEmployeeId: data.viewerEmployeeId,
        employeeId: target.employeeId,
        action: target.canCreateTeam ? "revoke" : "grant",
      }, controller.signal);
    } catch {
      // 通信断では保存が確定している場合もある。PATCHを再送しない。
    }
    if (controller.signal.aborted) return;
    flightRef.current = null;
    const result = grantResult(status);
    report(result);
    setTarget(null);
    setNotice(result === "saved" ? { changed: target } :
      { warning: result === "conflict" ? conflict : grantMessages[result] });
    refresh();
  }

  return (
    <>
      <a href={busy ? undefined : "/"} aria-disabled={busy} className="inline-flex items-center gap-2 text-sm font-medium text-slate-600 hover:underline dark:text-slate-300">
        <span aria-hidden="true">←</span>チーム一覧に戻る
      </a>
      <header className="my-6 sm:my-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h1 tabIndex={-1} ref={heading} className="text-2xl font-bold outline-none sm:text-3xl">社員管理</h1>
          <div className="flex flex-wrap gap-2">
            <a href={busy ? undefined : "/employees/invitations"} aria-disabled={busy}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-semibold hover:bg-slate-100 aria-disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900">
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" className="size-4">
                <rect x="2" y="5" width="20" height="14" rx="2" /><path d="m3 6 9 7 9-7" />
              </svg>
              招待管理
            </a>
            <button type="button" onClick={() => {
              if (!uncertain && !csvCodes) setNotice(null);
              refresh();
            }} disabled={busy}
              className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm font-semibold hover:bg-slate-100 disabled:opacity-50 dark:border-slate-700 dark:bg-slate-900">
              <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" className="size-4">
                <path d="M20 5v6h-6M20 11a8 8 0 1 0-1 6" />
              </svg>
              一覧を更新
            </button>
            <button type="button" disabled={busy} onClick={event => openRegistration(event.currentTarget, "csv")}
              className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-sky-300 bg-white px-3 py-2.5 text-sm font-semibold text-sky-800 hover:bg-sky-50 disabled:opacity-50 dark:border-sky-800 dark:bg-slate-900 dark:text-sky-300">
              <svg viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" className="size-4">
                <path d="M12 16V3m-5 5 5-5 5 5M4 15v5h16v-5" />
              </svg>
              CSVで登録
            </button>
            <button type="button" disabled={busy} onClick={event => openRegistration(event.currentTarget, "manual")}
              className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-sky-700 px-3 py-2.5 text-sm font-semibold text-white hover:bg-sky-800 disabled:opacity-50">
              <svg viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" className="size-4">
                <path d="M10 3v14M3 10h14" />
              </svg>
              社員を追加
            </button>
          </div>
        </div>
        <p className="mt-3 text-sm leading-6 text-slate-600 dark:text-slate-300">自社の社員を登録し、チーム作成権限を付与・解除できます。</p>
      </header>
      {warning && <p role="alert" className="mb-4 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">{warning}</p>}
      {saved && <p role="status" className="mb-4 rounded-xl bg-emerald-50 p-4 text-sm wrap-anywhere text-emerald-900">
        <bdi>{employeeNameLabel(saved.name)}</bdi>（<bdi>{employeeCodeLabel(saved.employeeCode)}</bdi>）のチーム作成権限を{saved.canCreateTeam ? "付与" : "解除"}しました。
      </p>}
      {uncertain && <p role="alert" className="mb-4 rounded-xl bg-amber-50 p-4 text-sm wrap-anywhere text-amber-900">
        登録結果を確認できません。社員ID「<bdi>{employeeCodeLabel(uncertain)}</bdi>」
        {found ? "は一覧にあります。氏名を確認してください。" : "は現在の一覧にありません。処理中の可能性があります。時間をおいて一覧を更新してください。"}
      </p>}
      {csvCodes && <p role="alert" className="mb-4 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
        登録結果を確認できません。現在の一覧にはCSVの社員IDが{csvCodes.size}件中{matches}件あります。
        処理中や別の登録の可能性があります。時間をおいて一覧を更新し、氏名を確認してください。
      </p>}
      {registration && (added ? (
        <p role="status" className="mb-4 rounded-xl bg-emerald-50 p-4 text-sm wrap-anywhere text-emerald-900">
          <bdi>{employeeNameLabel(added.name)}</bdi>（<bdi>{employeeCodeLabel(added.employeeCode)}</bdi>）{registration.replayed
            ? "は前回の操作で登録済みです。" : "を未招待で登録しました。"}
        </p>
      ) : <p role="alert" className="mb-4 rounded-xl bg-amber-50 p-4 text-sm text-amber-900">
        登録は完了しましたが、最新の一覧で該当する社員を確認できません。一覧を更新してください。
      </p>)}
      <div inert={busy}>
        <EmployeeList key={listVersion} data={data} open={(employee, button) => {
          if (!ready || flightRef.current) return;
          openerRef.current = button;
          setNotice(null);
          report(null);
          setTarget(employee);
        }} />
      </div>
      {adding === "csv" && <EmployeeCsvImport data={data} ready={ready} flightRef={flightRef}
        report={stage => report(stage, true)} refresh={refresh} resetList={() => setListVersion(n => n + 1)}
        cancel={exit => {
          setAdding(null);
          report(exit?.stage ?? null);
          if (exit) {
            setNotice(exit.stage === "uncertain" ? { csvCodes: exit.codes } : { warning: directoryMessages.reused });
            setListVersion(n => n + 1);
            refresh();
          }
        }} />}
      {adding === "manual" && <EmployeeRegistration viewer={data.viewerEmployeeId} ready={ready} flightRef={flightRef}
        report={report} denied={refresh}
        cancel={exit => {
          setAdding(null);
          if (exit.kind === "cancel") {
            report(null);
            if (exit.refresh) refresh();
            return;
          }
          // 再取得の失敗時にも個人情報を含まない案内を残す。照合は本人確認後の一覧で行う。
          report(exit.kind);
          if (exit.kind === "uncertain") {
            setNotice({ uncertain: exit.employeeCode });
            setListVersion(n => n + 1);
          } else {
            setNotice({ warning: directoryMessages.reused });
          }
          refresh();
        }}
        complete={(registered, replayed) => {
          setAdding(null);
          setNotice({ registered, replayed });
          setListVersion(n => n + 1);
          refresh();
        }} />}
      {ready && target && <GrantConfirmation employee={target} busy={busy}
        cancel={() => { if (!flightRef.current) setTarget(null); }} confirm={submit} />}
    </>
  );
}
