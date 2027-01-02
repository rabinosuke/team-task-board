import { setAttachments } from "@team-task-board/board-contracts/attachments";
import { readRequestDetail, type Decision } from "@team-task-board/board-contracts/requests";
import { ticketUrl } from "../board/ticket-api";

// 元のフォームは競合時の復元用に残す。ファイル名の変換は送信するコピーだけに行う。
function submissionBody(input: FormData) {
  const body = new FormData();
  for (const [name, value] of input) if (name !== "attachments") body.append(name, value);
  setAttachments(body, input.getAll("attachments").filter((value): value is File => value instanceof File));
  return body;
}

// 申請詳細と申請履歴の取得、操作後・競合時の応答に同じ検査を使う。
export async function requestDetail(teamId: string, id: string, input: AbortSignal | Decision | FormData) {
  const url = ticketUrl(teamId, id, "requests");
  const response = input instanceof AbortSignal
    ? await fetch(url, { signal: input, cache: "no-store" })
    : input instanceof FormData
      ? await fetch(url + "/resubmit", { method: "POST", body: submissionBody(input), signal: AbortSignal.timeout(60000) })
      : await fetch(url, { method: "PATCH", signal: AbortSignal.timeout(30000), headers: { "Content-Type": "application/json" }, body: JSON.stringify(input) });
  // 再提出後に中継サーバーが5xxを返しても、DBでは確定している場合がある。
  // 通信断と同じ経路で送信時の版と添付IDを保持し、復元時の二重追加を防ぐ。
  if (input instanceof FormData && response.status >= 500) {
    throw new Error("再提出の保存結果を確認できません。");
  }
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
