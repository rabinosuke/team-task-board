import { useLayoutEffect, useRef, useState, type RefObject } from "react";
import {
  csvByteLimit, csvHeader, csvMessages, parseEmployeeCsv, registeredCodeIssues, type CsvPreview as Preview,
} from "@team-task-board/contracts/employees";
import { useLeaveWarning } from "@/app/use-leave-warning";
import { directoryMessages, type AccessDenied, type DirectoryStage } from "./directory-save";
import { postEmployeeCsv, type Directory } from "./employees-api";
import CsvPreview, { CsvProblems } from "./csv-preview";

type Props = {
  data: Directory;
  ready: boolean;
  flightRef: RefObject<AbortController | null>;
  report: (stage: DirectoryStage | null) => void;
  refresh: (denied?: AccessDenied) => void;
  resetList: () => void;
  cancel: (exit: { stage: "uncertain"; codes: Set<string> } | { stage: "reused" } | null) => void;
};
type Selection = Preview & { bytes: ArrayBuffer; name: string; operationId: string };
type State =
  | { stage: "choose" | "reading" | "reused" }
  | { stage: "error"; message: string }
  | { stage: "review" | "registering" | "uncertain"; file: Selection }
  | { stage: "result"; count: number; replayed: boolean };

const template = "data:text/csv;charset=utf-8," + encodeURIComponent("\ufeff" + csvHeader + "\r\n");
const primary = "cursor-pointer rounded-lg bg-sky-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-sky-800 disabled:cursor-default disabled:opacity-50";
const secondary = "cursor-pointer rounded-lg border border-slate-300 px-4 py-2.5 text-sm font-semibold hover:bg-slate-100 disabled:opacity-50 dark:border-slate-600 dark:hover:bg-slate-800";

export default function EmployeeCsvImport({ data, ready, flightRef, report, refresh, resetList, cancel }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const warning = useRef<HTMLDivElement>(null);
  const correction = useRef<HTMLDivElement>(null);
  const picker = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<State>({ stage: "choose" });
  const busy = state.stage === "registering";
  const retry = state.stage === "uncertain";
  const file = "file" in state ? state.file : null;
  const selectable = !busy && !retry && state.stage !== "reading" && state.stage !== "reused";
  // 結果不明なら最新一覧に同じIDがあっても、初回の操作IDで確定結果を照会できる。
  const issues = file ? [...file.issues] : [];
  if (file && state.stage === "review") {
    // APIで確認済みの競合を残し、再取得で新たに判明した行だけ足す。
    const known = new Set(issues.filter(issue => issue.code === "taken").map(issue => issue.line));
    const latest = registeredCodeIssues(file.rows, data.employees.map(employee => employee.employeeCode));
    issues.push(...latest.filter(issue => !known.has(issue.line)));
  }
  const invalid = issues.length > 0;
  useLeaveWarning(!busy && Boolean(file));

  useLayoutEffect(() => {
    const node = dialog.current;
    if (!node || !ready) return;
    node.showModal();
    return () => node.close();
  }, [ready]);

  useLayoutEffect(() => {
    if (!ready || !dialog.current) return;
    dialog.current.scrollTop = 0;
    const target = warning.current ?? heading.current;
    target?.focus({ preventScroll: true });
    (correction.current ?? warning.current)?.scrollIntoView({ block: "nearest" });
  }, [ready, state, invalid]);

  function close() {
    if (!ready || flightRef.current) return;
    if (state.stage === "result") {
      setState({ stage: "choose" });
      report(null);
      return;
    }
    if (state.stage === "uncertain") {
      return cancel({ stage: "uncertain", codes: new Set(state.file.rows.map(row => row.fields.employeeCode)) });
    }
    cancel(state.stage === "reused" ? { stage: "reused" } : null);
  }

  async function choose(source: File) {
    if (!selectable || flightRef.current) return;
    report(null);
    if (source.size > csvByteLimit) return setState({ stage: "error", message: csvMessages.size });
    setState({ stage: "reading" });
    try {
      const bytes = await source.arrayBuffer();
      // 読み込み中に閉じた画面から、次の利用者の一覧を更新しない。
      if (!dialog.current) return;
      const preview = parseEmployeeCsv(new Uint8Array(bytes));
      setState({ stage: "review", file: { ...preview, bytes, name: source.name, operationId: crypto.randomUUID() } });
      refresh();
    } catch {
      setState({ stage: "error", message: "ファイルを読み込めませんでした。選び直してください。" });
    }
  }

  async function register() {
    if (!ready || flightRef.current || !file || issues.length || (!retry && state.stage !== "review")) return;
    const controller = new AbortController();
    flightRef.current = controller;
    setState({ stage: "registering", file });
    report("registering");
    const result = await postEmployeeCsv(data.viewerEmployeeId, file, controller.signal);
    if (controller.signal.aborted) return;
    flightRef.current = null;
    if (result === "login" || result === "forbidden") return refresh(result);
    if (Array.isArray(result)) {
      const duplicate = result.some(issue => issue.code === "taken");
      report(duplicate ? "duplicate" : "invalid");
      setState({ stage: "review", file: { ...file, issues: result } });
      if (duplicate) refresh();
      return;
    }
    report(result === "tooLarge" ? "invalid" : result);
    if (result === "registered" || result === "replayed") {
      setState({ stage: "result", count: file.rows.length, replayed: result === "replayed" });
      resetList();
      refresh();
    } else if (result === "uncertain") setState({ stage: result, file });
    else if (result === "reused") setState({ stage: result });
    else setState({ stage: "error", message: result === "tooLarge" ? csvMessages.size : "CSVの内容を確認し、選び直してください。" });
  }

  const step = state.stage === "result" ? 3 : file || state.stage === "reused" ? 2 : 1;
  const chooseButton = (
    <button type="button" className={primary} disabled={!selectable} onClick={() => picker.current?.click()}>
      {state.stage === "reading" ? "読み込み中…" : "CSVファイルを選択"}
    </button>
  );
  const actions = (
    <div className="flex flex-wrap items-center justify-between gap-3">
      {state.stage === "error" && chooseButton}
      <button type="button" className={secondary} disabled={busy} onClick={close}>
        {state.stage === "result" ? "閉じる" : state.stage === "reused" ? "一覧に戻る" : "キャンセル"}
      </button>
      {file && <button type="button" className={primary} disabled={busy || invalid}
        onClick={event => { if (event.detail <= 1) void register(); }}>{busy ? "登録中…" : "登録する"}</button>}
    </div>
  );
  return (
    <dialog ref={dialog} aria-labelledby="csv-title" onCancel={event => { event.preventDefault(); close(); }}
      className="m-auto max-h-[calc(100dvh-2rem)] w-[calc(100%-2rem)] max-w-2xl rounded-2xl bg-white p-5 text-slate-900 shadow-xl backdrop:bg-slate-950/50 sm:p-7 dark:bg-slate-900 dark:text-white">
      <div className="flex items-center justify-between gap-3">
        <h2 id="csv-title" tabIndex={-1} ref={heading} className="text-xl font-bold outline-none">
          {step === 1 ? "社員のCSV取込" : step === 2 ? "取込内容の確認" : "登録結果"}
        </h2>
        <span className="text-sm font-medium text-slate-500 dark:text-slate-300">{step} / 3</span>
      </div>
      <div aria-hidden="true" className="mt-4 mb-5 flex gap-1.5">
        {[1, 2, 3].map(n => <div key={n} className={"h-1 flex-1 rounded-full " + (n <= step ? "bg-sky-600" : "bg-slate-200 dark:bg-slate-700")} />)}
      </div>
      <input ref={picker} type="file" hidden accept=".csv,text/csv" aria-label="社員CSV" disabled={!selectable}
        onChange={event => {
          const source = event.currentTarget.files?.[0];
          event.currentTarget.value = "";
          if (source) void choose(source);
        }} />
      {step === 1 && <div className="space-y-4 text-sm leading-6">
        <p>1行目に<strong> 社員ID・氏名・メールアドレス </strong>を指定してください。列の順番は自由です。</p>
        {state.stage === "error" ? (
          <div ref={correction} className="scroll-my-3 space-y-3">
            <div ref={warning} role="alert" tabIndex={-1} className="rounded-lg bg-amber-50 p-3 text-amber-950 outline-none">
              {state.message}
            </div>
            {actions}
          </div>
        ) : (
          <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-8 text-center dark:border-slate-600 dark:bg-slate-800">
            {chooseButton}
            <p className="mt-3 text-xs text-slate-600 dark:text-slate-300">UTF-8 / Shift_JIS　1 MiB・1,000人まで</p>
          </div>
        )}
        <a href={template} download="社員登録テンプレート.csv" className="inline-block font-semibold text-sky-800 underline underline-offset-4 dark:text-sky-300">テンプレートをダウンロード</a>
      </div>}
      {file && <div className="space-y-3">
        <div ref={invalid ? correction : null} className="space-y-3">
          <div className="flex items-center justify-between gap-2 text-sm">
            <bdi className="truncate" title={file.name}>{file.name}</bdi>
            {selectable && <button type="button" className="shrink-0 cursor-pointer font-semibold text-sky-800 underline underline-offset-4 dark:text-sky-300"
              onClick={() => picker.current?.click()}>CSVを選び直す</button>}
          </div>
          {invalid && <CsvProblems issues={issues} warningRef={warning} />}
          {invalid && actions}
        </div>
        {retry && <div role="alert" ref={warning} tabIndex={-1} className="space-y-3 rounded-xl bg-amber-50 p-4 text-sm text-amber-950 outline-none">
          <p>{directoryMessages.uncertain} 同じ操作で再送しても二重には登録されません。</p>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={primary} onClick={event => { if (event.detail <= 1) void register(); }}>同じ内容で再送</button>
            <button type="button" className="cursor-pointer rounded-lg border border-amber-700 px-3 py-2 font-semibold"
              onClick={event => { if (event.detail <= 1) close(); }}>一覧に戻る</button>
          </div>
        </div>}
        <CsvPreview rows={file.rows} issues={issues} retry={retry} />
      </div>}
      {state.stage === "reused" && <p role="alert">{directoryMessages.reused}</p>}
      {state.stage === "result" && <div role="status" className="space-y-2 rounded-xl bg-emerald-50 p-5 text-emerald-950">
        <p className="text-lg font-bold">{state.count}人{state.replayed ? "は前回の操作で登録済みです。" : "を登録しました。"}</p>
        <p className="text-sm">全員未招待です。招待メールは送信されていません。</p>
      </div>}
      {!retry && !invalid && state.stage !== "error" && <div className="mt-6">{actions}</div>}
    </dialog>
  );
}
