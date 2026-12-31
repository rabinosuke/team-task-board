import { useMemo, useState } from "react";
import { employeeCodeLabel, employeeNameLabel } from "./employee-label";
import type { Directory, EmployeeRow } from "./employees-api";

type Props = {
  data: Directory;
  open: (employee: EmployeeRow, button: HTMLButtonElement) => void;
};

const filters = ["すべて", "付与済み", "未付与"] as const;

export default function EmployeeList({ data: { viewerEmployeeId, employees }, open }: Props) {
  const [filter, setFilter] = useState<typeof filters[number]>("すべて");
  const [search, setSearch] = useState("");
  const query = search.trim().normalize("NFC").toLowerCase();
  const labeled = useMemo(() => employees.map(row => ({
    row, name: employeeNameLabel(row.name), code: employeeCodeLabel(row.employeeCode),
  })), [employees]);
  const matched = labeled.filter(({ row, name, code }) =>
    [row.name, row.employeeCode, name, code].some(value => value.normalize("NFC").toLowerCase().includes(query)));
  const granted = matched.filter(({ row }) => row.canCreateTeam).length;
  const counts = { すべて: matched.length, 付与済み: granted, 未付与: matched.length - granted };
  const rows = matched.filter(({ row }) => filter === "すべて" || row.canCreateTeam === (filter === "付与済み"));

  return (
    <section aria-label="社員一覧"
      className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-4 p-3 sm:p-5">
        <label className="relative w-full sm:order-2 sm:w-64">
          <span className="sr-only">氏名・社員IDで検索</span>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
            className="pointer-events-none absolute top-3 left-3 size-4 text-slate-500 dark:text-slate-400">
            <circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" />
          </svg>
          <input type="search" value={search} placeholder="氏名・社員IDで検索" onChange={event => setSearch(event.target.value)}
            className="h-10 w-full rounded-lg border border-slate-300 pr-3 pl-9 text-sm outline-sky-600 dark:border-slate-600" />
        </label>
        <div role="group" aria-label="チーム作成権限で絞り込み" className="flex w-full rounded-lg bg-slate-100 p-1 sm:w-auto dark:bg-slate-800">
          {filters.map(option => (
            <button key={option} type="button" aria-pressed={filter === option} onClick={() => setFilter(option)}
              className="flex flex-1 cursor-pointer items-center justify-center gap-1 rounded-md px-1 py-2 text-xs font-semibold whitespace-nowrap text-slate-600 aria-pressed:bg-white aria-pressed:text-sky-800 aria-pressed:shadow-sm sm:gap-2 sm:px-4 sm:text-sm dark:text-slate-300 dark:aria-pressed:bg-slate-700 dark:aria-pressed:text-sky-200">
              {option}<span className="text-xs tabular-nums opacity-80">{counts[option]}</span>
            </button>
          ))}
        </div>
      </div>
      <div aria-hidden="true" className="hidden grid-cols-[2fr_1fr_6rem] items-center gap-4 border-y border-slate-200 bg-slate-50 px-6 py-3 text-xs font-semibold text-slate-600 sm:grid dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300">
        <span>氏名 / 社員ID</span><span>チーム作成権限</span><span className="text-center">操作</span>
      </div>
      {rows.length === 0 && <p role="status" className="px-4 py-12 text-center text-sm">条件に一致する社員はいません。</p>}
      <ul className="divide-y divide-slate-200 border-t border-slate-200 sm:border-0 dark:divide-slate-700 dark:border-slate-700">
        {rows.map(({ row, name, code }) => (
          <li key={row.employeeId}
            className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-2 px-4 py-4 hover:bg-slate-50 sm:grid-cols-[2fr_1fr_6rem] sm:gap-x-4 sm:px-6 dark:hover:bg-slate-800/70">
            <div className="flex min-w-0 items-center gap-3">
              <span aria-hidden="true" className="hidden size-10 shrink-0 items-center justify-center rounded-full bg-sky-50 font-semibold text-sky-800 sm:flex dark:bg-sky-950 dark:text-sky-200">
                {name === row.name ? Array.from(name.trim())[0] : "?"}
              </span>
              <div className="min-w-0">
                <p className="flex flex-wrap items-center gap-2 font-semibold">
                  <bdi className="wrap-anywhere">{name}</bdi>
                  {row.employeeId === viewerEmployeeId && <span className="rounded bg-slate-100 px-1.5 py-0.5 text-xs text-slate-600 dark:bg-slate-700 dark:text-slate-200">自分</span>}
                </p>
                <p className="mt-1 text-sm wrap-anywhere text-slate-500 dark:text-slate-400">
                  <span className="sm:sr-only">社員ID　</span><bdi>{code}</bdi>
                </p>
              </div>
            </div>
            <span className={"inline-flex w-fit items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold " +
              (row.canCreateTeam ? "bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300" :
                "bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300")}>
              <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />
              {row.canCreateTeam ? "付与済み" : "未付与"}
            </span>
            <button type="button" onClick={event => open(row, event.currentTarget)}
              aria-label={name + "（" + code + "）の権限を" + (row.canCreateTeam ? "解除" : "付与")}
              className={"col-start-2 row-span-2 row-start-1 w-24 cursor-pointer rounded-lg border py-2.5 text-sm font-semibold sm:col-auto sm:row-auto " +
                (row.canCreateTeam ? "border-slate-300 hover:bg-slate-100 dark:border-slate-600 dark:hover:bg-slate-700" :
                  "border-sky-200 bg-sky-50 text-sky-800 hover:bg-sky-100 dark:border-sky-700 dark:bg-sky-950 dark:text-sky-200")}>
              {row.canCreateTeam ? "解除する" : "付与する"}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
