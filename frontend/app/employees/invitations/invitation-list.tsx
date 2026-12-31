import { useMemo, useState } from "react";
import { canInvite, invitationLabels, type InvitationEmployee } from "@team-task-board/contracts/invitations";
import { employeeCodeLabel, employeeNameLabel } from "../employee-label";

type Props = {
  employees: InvitationEmployee[];
  open: (row: InvitationEmployee, button: HTMLButtonElement) => void;
};
const filters = ["all", "uninvited", "invited", "active"] as const;
const badges = {
  uninvited: "bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200",
  invited: "bg-sky-50 text-sky-800 dark:bg-sky-950 dark:text-sky-200",
  active: "bg-emerald-50 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200",
};

export default function InvitationList({ employees, open }: Props) {
  const [filter, setFilter] = useState<typeof filters[number]>("all");
  const [search, setSearch] = useState("");
  const query = search.trim().normalize("NFC").toLowerCase();
  const labeled = useMemo(() => employees.map(row => ({
    row, name: employeeNameLabel(row.name), code: employeeCodeLabel(row.employeeCode),
  })), [employees]);
  const matched = labeled.filter(({ row, name, code }) =>
    [row.name, row.employeeCode, row.email, name, code].some(value => value.normalize("NFC").toLowerCase().includes(query)));
  const counts = { all: matched.length, uninvited: 0, invited: 0, active: 0 };
  for (const { row } of matched) counts[row.status]++;
  const rows = matched.filter(({ row }) => filter === "all" || row.status === filter);
  return (
    <section aria-label="社員の招待状況"
      className="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm dark:border-slate-700 dark:bg-slate-900">
      <div className="flex flex-wrap items-center justify-between gap-3 p-3 sm:p-5">
        <label className="relative w-full sm:order-2 sm:w-64">
          <span className="sr-only">氏名・社員ID・メールで検索</span>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
            className="pointer-events-none absolute top-3 left-3 size-4 text-slate-500 dark:text-slate-400">
            <circle cx="10" cy="10" r="7" /><path d="m15 15 6 6" />
          </svg>
          <input type="search" value={search} placeholder="氏名・社員ID・メールで検索" onChange={event => setSearch(event.target.value)}
            className="h-10 w-full rounded-lg border border-slate-300 pr-2 pl-9 text-sm outline-sky-600 dark:border-slate-600" />
        </label>
        <div role="group" aria-label="招待状況で絞り込み"
          className="grid w-full grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1 sm:flex sm:w-auto dark:bg-slate-800">
          {filters.map(option => (
            <button key={option} type="button" aria-pressed={filter === option} onClick={() => setFilter(option)}
              className="cursor-pointer rounded-lg px-1 py-2 text-xs font-semibold text-slate-600 aria-pressed:bg-white aria-pressed:text-sky-800 aria-pressed:shadow-sm sm:px-3 sm:text-sm dark:text-slate-300 dark:aria-pressed:bg-slate-700 dark:aria-pressed:text-sky-200">
              {option === "all" ? "すべて" : invitationLabels[option]}<span className="ml-2 text-xs tabular-nums">{counts[option]}</span>
            </button>
          ))}
        </div>
      </div>
      <div aria-hidden="true" className="hidden grid-cols-[1fr_1.45fr_8rem_7rem] gap-4 bg-slate-50 px-6 py-3 text-xs font-semibold text-slate-600 md:grid dark:bg-slate-800 dark:text-slate-300">
        <span>氏名・社員ID</span><span>登録メールアドレス</span><span>招待状況</span><span className="text-center">操作</span>
      </div>
      <ul className="divide-y divide-slate-200 dark:divide-slate-700">
        {rows.map(({ row, name, code }) => (
          <li key={row.employeeId} className="grid grid-cols-2 items-center gap-3 px-4 py-4 text-sm wrap-anywhere md:grid-cols-[1fr_1.45fr_8rem_7rem] md:gap-4 md:px-6">
            <div className="col-span-2 md:col-span-1">
              <p className="font-semibold"><bdi>{name}</bdi></p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400">社員ID　<bdi>{code}</bdi></p>
            </div>
            <p className="col-span-2 text-slate-600 md:col-span-1 dark:text-slate-300"><bdi>{row.email}</bdi></p>
            <div>
              <span className={"inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-semibold " + badges[row.status]}>
                <span aria-hidden="true" className="size-1.5 rounded-full bg-current" />{invitationLabels[row.status]}
              </span>
              {row.expired && <p className="mt-1 text-xs font-medium text-amber-800 dark:text-amber-300">期限切れ</p>}
            </div>
            {canInvite(row) ? (
              <button type="button" aria-haspopup="dialog" onClick={event => open(row, event.currentTarget)}
                aria-label={(row.expired ? "再発行" : "招待する") + "　" + name + "　社員ID " + code}
                className="w-28 max-w-full cursor-pointer justify-self-end rounded-lg border border-sky-300 px-2 py-2.5 font-semibold text-sky-800 hover:bg-sky-50 dark:border-sky-700 dark:text-sky-300 dark:hover:bg-sky-950">
                {row.expired ? "再発行" : "招待する"}
              </button>
            ) : <span className="text-center text-xs text-slate-500 dark:text-slate-400">
              {row.status === "active" ? "—" : row.status === "invited" && !row.expired ? "設定待ち" : "宛先を要確認"}
            </span>}
          </li>
        ))}
      </ul>
      {!rows.length && <p role="status" className="px-4 py-10 text-center text-sm">条件に一致する社員はいません。</p>}
    </section>
  );
}
