import type { RefObject } from "react";
import { csvMessages, type CsvIssue, type CsvRow } from "@team-task-board/contracts/employees";
import { employeeCodeLabel, employeeNameLabel } from "./employee-label";

function clipped(value: string) {
  if (value.length <= 256) return value;
  // 長すぎる入力でも両端の不備を残す。省略位置でサロゲートペアを分断しない。
  const start = value.slice(0, 128).replace(/[\uD800-\uDBFF]$/, "");
  const end = value.slice(-128).replace(/^[\uDC00-\uDFFF]/, "");
  return start + "…" + end;
}

export function CsvProblems({ issues, warningRef }: { issues: CsvIssue[]; warningRef: RefObject<HTMLDivElement | null> }) {
  const errors = new Map<number, string[]>();
  for (const issue of issues) {
    const messages = errors.get(issue.line) ?? [];
    messages.push(csvMessages[issue.code]);
    errors.set(issue.line, messages);
  }
  return (
    <div ref={warningRef} tabIndex={-1} role="alert" className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-950 outline-none">
      <p className="font-semibold">{errors.size}行に不備があります。全員の登録を止めています。</p>
      <ul className="mt-2 max-h-[min(8rem,26dvh)] space-y-1 overflow-auto" tabIndex={0} aria-label="修正する行">
        {[...errors].sort(([a], [b]) => a - b).map(([line, messages]) =>
          <li key={line}><strong>{line}行目</strong>　{messages.join(" ")}</li>)}
      </ul>
      <p className="mt-2">修正したCSVを選び直してください。</p>
    </div>
  );
}

export default function CsvPreview({ rows, issues, retry }: { rows: CsvRow[]; issues: CsvIssue[]; retry: boolean }) {
  const errors = new Set(issues.map(issue => issue.line));
  return (
    <>
      {errors.size === 0 && (retry ? <p className="text-sm font-semibold">送信した内容（{rows.length}人）</p> : (
        <p className="rounded-xl bg-sky-50 px-4 py-3 text-sm leading-6 text-sky-950">
          <strong>{rows.length}人</strong>を未招待で登録します。招待メールは送信されません。
        </p>
      ))}
      {rows.length > 0 && (
        <div tabIndex={0} role="region" aria-label="取込内容" className="max-h-[40dvh] overflow-auto rounded-xl border border-slate-200 dark:border-slate-700">
          <table className="w-full min-w-[32rem] table-fixed text-left text-sm wrap-anywhere">
            <thead className="sticky top-0 bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
              <tr>
                <th className="w-16 p-3">行</th><th className="w-1/5 p-3">社員ID</th>
                <th className="w-1/4 p-3">氏名</th><th className="p-3">メールアドレス</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-700">
              {rows.map(({ line, fields }) => (
                <tr key={line} className={errors.has(line) ? "bg-amber-50 text-amber-950" : ""}>
                  <th className="p-3 font-medium tabular-nums">{line}</th>
                  <td className="p-3"><bdi>{employeeCodeLabel(clipped(fields.employeeCode))}</bdi></td>
                  <td className="p-3 whitespace-pre-wrap"><bdi>{employeeNameLabel(clipped(fields.name))}</bdi></td>
                  <td className="p-3"><bdi>{clipped(fields.email)}</bdi></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </>
  );
}
