import type { TeamSummary } from "@team-task-board/board-contracts/teams";

export type CreationCheck = { viewer: string; name: string; previousIds: Set<string> };

// 読み上げで区別しにくい名前だけ補足を付ける。照合・リンクは常に完全なIDを使う。
export function labelTeams(teams: TeamSummary[]) {
  const names = new Map<string, number>();
  const prefixes = new Set<string>();
  const collisions = new Set<string>();
  const rows = teams.map(team => {
    const key = team.name.normalize("NFC").replace(/[\p{Default_Ignorable_Code_Point}]/gu, "").trim().replace(/\s+/gu, " ");
    const prefix = team.teamId.toLowerCase().slice(0, 8);
    names.set(key, (names.get(key) ?? 0) + 1);
    if (prefixes.has(prefix)) collisions.add(prefix);
    prefixes.add(prefix);
    return { team, key, prefix };
  });
  return rows.map(({ team, key, prefix }) => ({
    ...team, code: names.get(key) === 1 ? null : collisions.has(prefix) ? team.teamId : prefix,
  }));
}

export function isCreationViewer(check: CreationCheck | null, viewer: string): check is CreationCheck {
  return check !== null && check.viewer.toLowerCase() === viewer.toLowerCase();
}

export function describeCreationCheck(check: CreationCheck | null, viewer: string, rows: ReturnType<typeof labelTeams>) {
  if (!isCreationViewer(check, viewer)) return null;
  const matches = rows.filter(row => row.name === check.name);
  const added = matches.filter(row => !check.previousIds.has(row.teamId.toLowerCase()));
  const count = matches.length ? "現在の一覧には同名のチームが" + matches.length + "件あります。" : "同名のチームはまだ一覧にありません。";
  const codes = added.map(row => row.code).filter(Boolean);
  // 一覧に増えた行は別の人の操作による可能性もある。
  const detail = added.length === 0 ? "作成処理中の可能性があります。時間をおいて一覧を更新してください。"
    : codes.length ? "送信前の一覧になかったチームの識別番号は " + codes.join("、") + " です。"
    : "送信前の一覧になかったチームです。";
  return "作成結果は未確認です。" + count + detail;
}
