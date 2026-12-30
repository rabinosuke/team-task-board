import { useState } from "react";
import {
  CREATION_MODES, SCOPES, PERMISSIONS, isPermission,
  type PermissionCode, type TeamRules, type TeamSettings,
} from "@team-task-board/board-contracts/settings";
import { ruleLabels, choices, scopePermissions, scopeFor, permissionLabels, hints } from "./settings-model";

const control = "mt-2 w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm text-slate-900 focus:outline-2 focus:outline-sky-600 dark:border-slate-600 dark:bg-slate-900 dark:text-slate-100";
const panel = "min-w-0 rounded-2xl border border-slate-200 bg-white p-5 shadow-sm sm:p-6 dark:border-slate-700 dark:bg-slate-900";
const note = "mt-1.5 text-sm leading-6 text-slate-600 dark:text-slate-300";
const check = "size-4 shrink-0 cursor-pointer accent-sky-700";

type Props = { value: TeamSettings; update: (next: TeamSettings) => void };

export default function SettingsFields({ value, update }: Props) {
  const [code, setCode] = useState<PermissionCode>("approve");
  const [search, setSearch] = useState("");
  const { rules, members } = value;
  const candidates = members.filter(m => m.role === "member");
  const leaders = members.filter(m => m.role === "leader");
  const visible = candidates.filter(m => m.name.toLowerCase().includes(search.trim().toLowerCase()));
  const count = (key: PermissionCode) => candidates.filter(m => m.permissions.includes(key)).length;
  const scope = scopeFor(rules, code);
  const picked = count(code);

  function setRule(change: Partial<TeamRules>) {
    update({ ...value, rules: { ...rules, ...change } });
  }
  function selectPermission(next: PermissionCode) {
    setCode(next);
    setSearch("");
  }

  return (
    <div className="grid min-w-0 items-start gap-5 lg:grid-cols-2">
      <section className={panel} aria-labelledby="rules">
        <h2 className="text-lg font-bold" id="rules">チーム全体のルール</h2>
        <p className={note}>操作ごとに、誰が実行できるかを選びます。</p>
        <label className="mt-5 block text-sm font-semibold">{ruleLabels.creationMode}
          <select className={control} value={rules.creationMode} onChange={e => {
            const mode = CREATION_MODES.find(mode => mode === e.target.value);
            if (mode) setRule({ creationMode: mode });
          }}>
            {CREATION_MODES.map(key => <option key={key} value={key}>{choices[key]}</option>)}
          </select>
        </label>
        {rules.creationMode !== "all_direct" && (
          <p className={note}>{rules.creationMode === "selected_direct"
            ? "指定者以外の一般メンバーは起票も申請もできません。"
            : "リーダーと指定者は直接起票できます。その他の人が申請したチケットは承認後にボードに載ります。"}</p>
        )}
        {(Object.keys(scopePermissions) as (keyof typeof scopePermissions)[]).map(field => {
          const operation = scopePermissions[field];
          const total = count(operation);
          return (
            <div className="mt-5" key={field}>
              <label className="block text-sm font-semibold">{ruleLabels[field]}
                <select className={control} value={rules[field]} onChange={e => {
                  const scope = SCOPES.find(item => item === e.target.value);
                  if (scope) setRule({ [field]: scope });
                }}>
                  {SCOPES.map(key => <option key={key} value={key}>{choices[key]}</option>)}
                </select>
              </label>
              {rules[field] === "selected_members" && (
                <button type="button" className="mt-2 cursor-pointer text-sm text-sky-800 underline underline-offset-4 dark:text-sky-300"
                  onClick={() => { selectPermission(operation); document.getElementById("permission")?.focus(); }}>
                  {total ? "指定したメンバー " + total + "人を確認" : "現在の対象はリーダーのみ。メンバーを指定"}
                </button>
              )}
              {operation === "approve" && <p className={note}>承認できる人は過去の申請履歴も閲覧できます。</p>}
              {operation === "approve" && rules.approvalScope === "all_members" && (
                <p role="status" className="mt-2 rounded-lg bg-amber-50 p-3 text-sm leading-6 text-amber-900 dark:bg-amber-950 dark:text-amber-100">
                  差し戻し理由や修正前の申請内容もチーム全員が閲覧できます。
                </p>
              )}
            </div>
          );
        })}
        <label className="mt-6 flex cursor-pointer items-center gap-3 border-t border-slate-200 pt-5 text-sm font-semibold dark:border-slate-700">
          <input type="checkbox" className={check} checked={rules.selfAssignEnabled}
            onChange={e => setRule({ selfAssignEnabled: e.target.checked })} />
          {ruleLabels.selfAssignEnabled}
        </label>
        <p className={note}>オンにすると全員が未割当のチケットを引き受けられます。</p>
      </section>

      <section className={panel} aria-labelledby="individual">
        <h2 className="text-lg font-bold" id="individual">個別権限</h2>
        <p className={note}>操作を選び、許可する一般メンバーにチェックを入れます。</p>
        <label className="mt-5 block text-sm font-semibold">操作を選択
          <select className={control} id="permission" value={code} onChange={e => {
            if (isPermission(e.target.value)) selectPermission(e.target.value);
          }}>
            {PERMISSIONS.map(key => <option key={key} value={key}>{permissionLabels[key]}（{count(key)}人）</option>)}
          </select>
        </label>
        <div className="mt-3 rounded-xl bg-sky-50 px-4 py-3 text-sm leading-6 text-sky-950 dark:bg-sky-950 dark:text-sky-100">
          <p className="font-semibold">適用対象　{scope === "all_members" ? "チームの全メンバー" :
            scope === "leaders" || !picked ? "リーダーのみ" : "リーダーと指定した" + picked + "人"}</p>
          <p className="mt-1">{hints[code]}</p>
          {scope !== "selected_members" && <p className="mt-2 font-medium">
            現在は個別指定が適用されません。指定を有効にするには、チーム全体のルールを変更してください。
          </p>}
        </div>
        <label className="mt-5 block text-sm font-semibold">メンバー検索
          <input type="search" onKeyDown={e => { if (e.key === "Enter") e.preventDefault(); }} className={control} placeholder="氏名で検索" value={search} onChange={e => setSearch(e.target.value)} />
        </label>
        <div className="mt-4 flex justify-between text-sm text-slate-600 dark:text-slate-300">
          <span>一般メンバー {visible.length}人</span><span>指定 {picked}人</span>
        </div>
        <div className="mt-2 max-h-72 divide-y divide-slate-200 overflow-auto border-y border-slate-200 dark:divide-slate-700 dark:border-slate-700">
          {visible.length === 0 && <p className="py-5 text-center text-sm">{candidates.length ? "該当するメンバーはいません。" : "一般メンバーがいません。"}</p>}
          {visible.map(m => {
            const selected = m.permissions.includes(code);
            return <label className="flex cursor-pointer items-center gap-3 px-2 py-3 text-sm hover:bg-slate-50 dark:hover:bg-slate-800" key={m.employeeId}>
              <input className={check} type="checkbox" checked={selected} aria-label={m.name}
                onChange={() => update({ ...value, members: members.map(entry => entry === m ? {
                  ...entry, permissions: selected ? entry.permissions.filter(p => p !== code) : [...entry.permissions, code],
                } : entry) })} />
              <span className="min-w-0 flex-1 wrap-anywhere font-medium">{m.name}</span>
              {selected && <span className="text-xs font-medium text-sky-800 dark:text-sky-300">{scope === "selected_members" ? "指定中" : "指定あり・適用外"}</span>}
            </label>;
          })}
        </div>
        <p className={note + " wrap-anywhere"}>リーダー（{leaders.map(m => m.name).join("、")}）は役割で許可されます。保持中の個別権限はメンバー管理で確認できます。</p>
      </section>
    </div>
  );
}
