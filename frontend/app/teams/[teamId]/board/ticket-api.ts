import { readCreatedTicket, readTicketDetail } from "@team-task-board/board-contracts/tickets";

// ボードAPIから具体的な案内が返らない場合も、状況に合うメッセージを出す。
function errorMessage(status: number, body: unknown) {
  if (status === 401) return "ログインの有効期限が切れました。もう一度ログインしてください。";
  if (status === 413) return "送信サイズが上限を超えました。添付資料や入力内容を確認してください。";

  if (
    body && typeof body === "object" && "message" in body &&
    typeof body.message === "string" && body.message.trim() !== ""
  ) {
    return body.message;
  }

  switch (status) {
    case 400: return "入力内容を確認してください。";
    case 403: return "起票する権限がありません。";
    case 404: return "チームが見つかりません。";
    case 409: return "起票方法が変わりました。画面を更新してください。";
    case 503: return "現在サービスを利用できません。再送する前に起票結果を確認してください。";
    default: return "送信結果を確認できませんでした。再送する前に起票結果を確認してください。";
  }
}

// 送信結果の読み取りまでを担当し、パネルの開閉はフォーム側で行う。
export async function sendCreateTicketRequest(teamId: string, formData: FormData) {
  const response = await fetch(`/api/teams/${encodeURIComponent(teamId)}/tickets`, {
    method: "POST",
    body: formData,
  });

  // NginxなどからJSON以外の応答が返ることもある。
  const body: unknown = await response.json().catch(() => null);
  if (response.status !== 201) {
    return {
      ok: false,
      status: response.status,
      message: errorMessage(response.status, body),
    } as const;
  }

  return { ok: true, ticket: readCreatedTicket(body) } as const;
}

// カードを押したときに、選んだチケットを1件取得する。
export async function fetchTicketDetail(
  teamId: string,
  ticketId: string,
  signal: AbortSignal,
) {
  const team = encodeURIComponent(teamId);
  const id = encodeURIComponent(ticketId);

  const response = await fetch(`/api/teams/${team}/tickets/${id}`, {
    method: "GET",
    cache: "no-store",
    signal,
  });

  // エラー時の画面表示は呼び出し元で決める。
  if (response.status !== 200) {
    return { ok: false, status: response.status } as const;
  }

  // ④の応答チェックを通して、選択したチケットかも確認する。
  const ticket = readTicketDetail(await response.json());
  if (ticket.id !== ticketId) {
    throw new Error("チケットIDが一致しません");
  }

  return { ok: true, ticket } as const;
}
