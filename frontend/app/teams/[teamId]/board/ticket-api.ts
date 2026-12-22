// 指定したチームにチケットの起票を依頼する。
export function sendCreateTicketRequest(
  teamId: string,
  formData: FormData,
): Promise<Response> {

  // チームIDを使って送信先のURLを作る。
  const url = `/api/teams/${encodeURIComponent(teamId)}/tickets`;

  // 入力内容と添付ファイルをまとめて送る。
  return fetch(url, {
    method: "POST",
    body: formData,
  });
}