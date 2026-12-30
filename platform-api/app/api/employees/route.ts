import { EMPLOYEE_SESSION_COOKIE_NAME } from "@team-task-board/contracts/auth";
import { NextResponse, type NextRequest } from "next/server";
import { authResponse } from "@/platform/auth/auth-response";
import { listEmployees } from "@/platform/employees/list-employees";

export function GET(request: NextRequest) {
  return authResponse(async () => {
    const result = await listEmployees(request.cookies.get(EMPLOYEE_SESSION_COOKIE_NAME)?.value);
    if (!result) return NextResponse.json({ message: "ログインしてください。" }, { status: 401 });
    if (result === "forbidden") {
      return NextResponse.json({ message: "社員管理は会社管理者のみ利用できます。" }, { status: 403 });
    }
    return NextResponse.json(result);
  });
}
