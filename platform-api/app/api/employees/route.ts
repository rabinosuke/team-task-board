import { EMPLOYEE_SESSION_COOKIE_NAME } from "@team-task-board/contracts/auth";
import { parseEmployeeRegistration } from "@team-task-board/contracts/employees";
import { isUuid } from "@team-task-board/validation";
import { NextResponse, type NextRequest } from "next/server";
import { authResponse } from "@/platform/auth/auth-response";
import { findActiveEmployeeSession } from "@/platform/auth/find-active-employee-session";
import { listEmployees } from "@/platform/employees/list-employees";
import { registerEmployee } from "@/platform/employees/register-employee";

const login = () => NextResponse.json({ message: "ログインしてください。" }, { status: 401 });
const forbidden = () => NextResponse.json({ message: "社員管理は会社管理者のみ利用できます。" }, { status: 403 });

export function GET(request: NextRequest) {
  return authResponse(async () => {
    const result = await listEmployees(request.cookies.get(EMPLOYEE_SESSION_COOKIE_NAME)?.value);
    if (!result) return login();
    return result === "forbidden" ? forbidden() : NextResponse.json(result);
  });
}

export function POST(request: NextRequest) {
  return authResponse(async () => {
    const token = request.cookies.get(EMPLOYEE_SESSION_COOKIE_NAME)?.value;
    const viewer = await findActiveEmployeeSession(token);
    if (!viewer) return login();
    const site = request.headers.get("sec-fetch-site");
    if (!viewer.isCompanyAdmin || (site && site !== "same-origin")) return forbidden();
    const operationId = request.headers.get("idempotency-key");
    const isJson = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === "application/json";
    const input = isJson && parseEmployeeRegistration(await request.json().catch(() => null));
    if (!isUuid(operationId) || !input) {
      return NextResponse.json({ message: "登録内容を確認してください。" }, { status: 400 });
    }

    switch (await registerEmployee(token, viewer, input, operationId)) {
      case "login": return login();
      case "forbidden": return forbidden();
      case "duplicate": return NextResponse.json({ code: "employee_code_taken" }, { status: 409 });
      case "reused": return NextResponse.json({ code: "operation_reused" }, { status: 409 });
      case "created": return new NextResponse(null, { status: 204 });
      case "replayed": return new NextResponse(null, { status: 204, headers: { "Idempotency-Replayed": "true" } });
    }
  });
}
