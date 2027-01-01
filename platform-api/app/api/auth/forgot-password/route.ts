import { after, NextResponse } from "next/server";
import { isUuid } from "@team-task-board/validation";
import { readResetRequest } from "@team-task-board/contracts/password";
import { requestPasswordReset } from "@/platform/auth/request-password-reset";
import { passwordRequest } from "../password-request";

export function POST(request: Request) {
  return passwordRequest(request, async body => {
    const codes = readResetRequest(body);
    const operationId = request.headers.get("idempotency-key");
    if (!codes || !isUuid(operationId)) return new NextResponse(null, { status: 400 });

    // 検索とSMTPは応答後に行い、登録の有無や配送結果を申込者に返さない。
    after(async () => {
      try {
        await requestPasswordReset(codes, operationId.toLowerCase());
      } catch {
        console.error("パスワード再設定メールの処理に失敗しました。");
      }
    });
    return new NextResponse(null, { status: 202 });
  });
}
