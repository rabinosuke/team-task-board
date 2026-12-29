import {
  allowsScope, PERMISSIONS, RULE_KEYS,
  type PermissionCode, type RuleKey, type SettingsIssue, type SettingsChange, type TeamRules, type TeamSettings,
} from "@team-task-board/board-contracts/settings";

export const ruleLabels: Record<RuleKey, string> = {
  creationMode: "起票方法", approvalScope: "起票申請の承認", editScope: "チケットの編集",
  reassignScope: "担当者の変更", selfAssignEnabled: "未割当を自分で引き受ける",
};
export const choices = {
  all_direct: "全員が直接起票", selected_direct: "リーダーと指定者のみ起票", approval_required: "指定者以外は申請",
  all_members: "チームの全メンバー", leaders: "リーダーのみ", selected_members: "リーダーと指定者",
};
export const permissionLabels: Record<PermissionCode, string> = {
  create_direct: "直接起票", approve: "起票申請の承認", edit: "チケットの編集", assign: "割り振り",
  reassign: "担当者の変更", unassign: "未割当に戻す", change_status: "ステータス変更",
  delete_attachment: "添付資料の削除", archive: "アーカイブと解除",
};
export const hints: Record<PermissionCode, string> = {
  create_direct: "承認を待たずにチケットを作成できます。",
  approve: "自分の申請は承認できません。承認時に担当者を指定するには「割り振り」も必要です。",
  edit: "タイトル・説明・期限の編集と資料の追加ができます。",
  assign: "未割当のチケットを他の人に割り振れます。直接起票や承認ができる場合は、その時点でも担当者を指定できます。",
  reassign: "担当済みのチケットを別のメンバーへ引き継げます。",
  unassign: "現在の担当者を外して未割当に戻せます。",
  change_status: "他の人の担当分や未割当も移動できます。自分の担当分は個別の許可がなくても移動できます。",
  delete_attachment: "他の人の添付資料も削除できます。編集権限がある添付者は自分の資料を削除できます。",
  archive: "アーカイブと解除の両方ができます。",
};
export const scopePermissions = {
  approvalScope: "approve", editScope: "edit", reassignScope: "reassign",
} as const;

export function scopeFor(rules: TeamRules, code: PermissionCode) {
  if (code === "create_direct") return rules.creationMode === "all_direct" ? "all_members" : "selected_members";
  for (const key of Object.keys(scopePermissions) as (keyof typeof scopePermissions)[]) {
    if (scopePermissions[key] === code) return rules[key];
  }
  return "selected_members";
}

export function display(value: TeamRules[RuleKey]) {
  return typeof value === "boolean" ? value ? "許可する" : "許可しない" : choices[value];
}

// APIが返す位置を送信時の入力に照合する。社員名は画面が取得済みの候補からだけ選ぶ。
export function describeIssue(issue: SettingsIssue, change: SettingsChange, draft: TeamSettings) {
  switch (issue.field) {
    case "permissions": {
      const item = issue.index === undefined ? undefined : change.permissions[issue.index];
      const member = item && draft.members.find(m => m.employeeId === item.employeeId);
      return member ? permissionLabels[item.code] + "（" + member.name + "）" : "個別権限";
    }
    case "expectedViewerEmployeeId": case "version": case "form": return "チーム設定";
    case "rules": return "チーム全体のルール";
    default: return ruleLabels[issue.field];
  }
}

type ReviewLine = { key: string; text: string };

export function review(base: TeamSettings, draft: TeamSettings) {
  const change: SettingsChange = { expectedViewerEmployeeId: base.team.viewerEmployeeId, version: base.version, rules: {}, permissions: [] };
  const lines: ReviewLine[] = [];
  const warnings: ReviewLine[] = [];
  for (const key of RULE_KEYS) {
    const value = draft.rules[key];
    if (value === base.rules[key]) continue;
    Object.assign(change.rules, { [key]: value });
    lines.push({ key: "rule/" + key, text: ruleLabels[key] + "　" + display(base.rules[key]) + " → " + display(value) });
  }
  const originals = new Map(base.members.map(m => [m.employeeId, m]));
  for (const code of PERMISSIONS) {
    const nextScope = scopeFor(draft.rules, code);
    const priorScope = scopeFor(base.rules, code);
    const added: string[] = [], lost: string[] = [];
    for (const member of draft.members) {
      const prior = originals.get(member.employeeId);
      if (member.role !== "member" || !prior) continue;
      const before = prior.permissions.includes(code);
      const granted = member.permissions.includes(code);
      if (before !== granted) {
        change.permissions.push({ employeeId: member.employeeId, code, granted });
        const note = nextScope === "all_members" ? "（全員が対象のまま）" :
          nextScope === "leaders" ? "（指定は適用外）" : "";
        lines.push({
          key: code + "/" + member.employeeId,
          text: permissionLabels[code] + "　" + member.name + (granted ? " を指定" : " の指定を解除") + note,
        });
      }
      const previous = allowsScope(false, priorScope, before);
      const current = allowsScope(false, nextScope, granted);
      if (current !== previous) (current ? added : lost).push(member.name);
    }
    if (code === "approve") {
      if (added.length) warnings.push({ key: "approve/added", text: "過去の申請履歴も閲覧できるようになる人　" + added.join("、") });
      if (lost.length) warnings.push({ key: "approve/lost", text: "他の人の申請履歴が見られなくなる人　" + lost.join("、") });
    }
    // 閲覧範囲の増減とは別に、切り替え後も承認できる人を明記する。
    if (nextScope === "selected_members" && (priorScope !== nextScope ||
      (code === "approve" && (added.length || lost.length)))) {
      const names = draft.members.filter(m => m.role === "member" && m.permissions.includes(code)).map(m => m.name);
      lines.push({
        key: "scope/" + code,
        text: permissionLabels[code] + " の適用対象　" + (names.length ? "リーダーと " + names.join("、") : "リーダーのみ"),
      });
    }
  }
  return { change, lines, warnings };
}

// 同じ社員でも再加入後は以前の変更案を引き継がない。
export function restorablePermissions(base: TeamSettings, latest: TeamSettings, change: SettingsChange) {
  const versions = new Map(base.members.map(m => [m.employeeId, m.membershipVersion]));
  const eligible = new Set(latest.members.filter(m => m.role === "member" &&
    versions.has(m.employeeId) && versions.get(m.employeeId) === m.membershipVersion).map(m => m.employeeId));
  return change.permissions.filter(p => eligible.has(p.employeeId));
}

// 最新版の版番号・メンバー・関係のない変更をそのまま使う。再適用しても自動保存はしない。
export function reapply(latest: TeamSettings, change: SettingsChange) {
  if (change.expectedViewerEmployeeId !== latest.team.viewerEmployeeId) return latest;
  const members = latest.members.map(member => {
    if (member.role !== "member") return member;
    const codes = new Set(member.permissions);
    for (const item of change.permissions) {
      if (item.employeeId !== member.employeeId) continue;
      if (item.granted) codes.add(item.code);
      else codes.delete(item.code);
    }
    return { ...member, permissions: [...codes] };
  });
  return { ...latest, rules: { ...latest.rules, ...change.rules }, members };
}
