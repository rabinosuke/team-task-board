import { readSettings, readSettingsIssue, type SettingsChange } from "@team-task-board/board-contracts/settings";

export async function requestSettings(teamId: string, signal: AbortSignal, change?: SettingsChange) {
  const response = await fetch(`/api/teams/${encodeURIComponent(teamId)}/settings`, {
    ...(change ? {
      method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(change),
    } : { method: "GET" }),
    cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
  });
  const { status } = response;
  if (status === 200 || status === 409) {
    return { status, data: readSettings(await response.json(), teamId) } as const;
  }
  if (status === 204 || status === 401 || status === 403 || status === 404) return { status } as const;
  if (status === 400) {
    const body = await response.json().catch(() => null);
    return { status, issue: readSettingsIssue(body?.issue), message: typeof body?.message === "string" ? String(body.message) : "設定内容を確認してください。" } as const;
  }
  throw new Error("チーム設定の通信に失敗しました。");
}
