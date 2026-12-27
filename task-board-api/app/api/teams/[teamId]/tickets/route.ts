import { invalidOperation } from "../../../../../tickets/ticket-operation";
import { isUuid } from "@team-task-board/validation";
import { NextResponse, type NextRequest } from "next/server";
import { getCurrentEmployee } from "../../../../../platform/get-current-employee";
import { getTicketPermissions } from "../../../../../teams/get-ticket-permissions";
import { validateTicket } from "../../../../../tickets/validate-ticket";
import { createTicket } from "../../../../../tickets/create-ticket";

// 画面から POST /api/teams/{teamId}/tickets が届くと、ここから始まる。
export async function POST(
  request: NextRequest,
  { params }: { params: Promise<{ teamId: string }> },
) {
  try {
    // 1. Cookieからログイン中の社員を確認する。
    const employee = await getCurrentEmployee(request);

    if (!employee) {
      return reply(401, {
        message: "ログインしてください。",
      });
    }

    // ブラウザが別のオリジンから送ったリクエストを拒否する。
    const site = request.headers.get("sec-fetch-site");

    if (site && site !== "same-origin") {
      return reply(403, {
        message: "送信元を確認できません。",
      });
    }

    // 2. URLからチームIDを取り出す。
    const { teamId } = await params;

    // チームIDの形式が正しいか確認する。
    if (!isUuid(teamId)) {
      return reply(404, {
        message: "チームが見つかりません。",
      });
    }

    // 同じ会社のチームに現在所属しているか確認し、
    // チケットの操作権限を取得する。
    const permissions = await getTicketPermissions(
      employee,
      teamId,
    );

    if (!permissions) {
      return reply(404, {
        message: "チームが見つかりません。",
      });
    }

    // 3. 直接起票も起票申請もできない場合は終了する。
    if (permissions.mode === "forbidden") {
      return reply(403, {
        message: "起票する権限がありません。",
      });
    }

    const operationId = request.headers.get("Idempotency-Key");
    if (!isUuid(operationId)) return reply(400, { message: invalidOperation });

    // 4. 画面のfetchで送ったFormDataを受け取る。
    const formData = await request.formData().catch(() => null);

    // フォームの内容を読み取れなかった場合は終了する。
    if (!formData) {
      return reply(400, {
        message: "フォームを読み取れません。",
      });
    }

    // 表示後に権限が変わっても、申請を本人の意図に反して直接起票しない。
    // 許可する操作は常にDBの権限で決める。旧フォームはこの項目を送らない。
    const expectedMode = formData.get("expectedMode");
    if (expectedMode !== null && expectedMode !== permissions.mode) {
      return reply(409, {
        message: "起票方法が変わりました。画面を更新してください。",
      });
    }

    // 5. サーバー側でも入力内容をチェックする。
    // タイトル・説明・期限・担当者・添付資料が対象。
    const input = await validateTicket(formData, permissions);

    // 入力内容に問題がある場合はエラーを返す。
    if (!input.ok) {
      return reply(input.status, {
        message: input.message,
      });
    }

    // 6. チケットを登録する。
    // 保存直前の権限確認、採番、DB登録、履歴保存を行う。
    const result = await createTicket(
      employee,
      teamId,
      input.value,
      permissions,
      operationId,
    );

    // 登録できなかった場合はエラーを返す。
    if (!result.ok) {
      return reply(result.status, {
        message: result.message,
      });
    }

    // 7. 登録が完了したらチケットの情報を画面に返す。
    const response = reply(201, { ticket: result.ticket });
    if (result.replayed) response.headers.set("Idempotency-Replayed", "true");
    return response;

  } catch {
    // 認証先やDBなどで障害が発生した場合。
    return reply(503, {
      message: "起票結果を確認できませんでした。",
    });
  }
}

// 画面にJSON形式で処理結果を返すための共通関数。
function reply(status: number, body: object) {
  return NextResponse.json(body, {
    status,

    // 社員ごとの応答をキャッシュさせない。
    headers: { "Cache-Control": "no-store" },
  });
}
