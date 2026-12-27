import { readRequestDetail, type Decision } from "@team-task-board/board-contracts/requests";
import { ticketUrl } from "../board/ticket-api";

// 申請詳細と申請履歴の取得、操作後・競合時の応答に同じ検査を使う。
export async function requestDetail(teamId: string, id: string, input: AbortSignal | Decision | FormData) {
  const url = ticketUrl(teamId, id, "requests");
  const response = input instanceof AbortSignal
    ? await fetch(url, { signal: input, cache: "no-store" })
    : input instanceof FormData
      ? await fetch(url + "/resubmit", { method: "POST", body: input })
      : await fetch(url, { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  const body = await response.json().catch(() => null);
  if (response.status === 200 || response.status === 409) {
    return { status: response.status, detail: readRequestDetail(body, id) } as const;
  }
  return {
    status: response.status,
    message: response.status === 413 ? "送信サイズの上限を超えました。" :
      typeof body?.message === "string" ? body.message : "起票申請を確認できませんでした。",
  } as const;
}
