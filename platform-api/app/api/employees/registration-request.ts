import { EMPLOYEE_SESSION_COOKIE_NAME } from "@team-task-board/contracts/auth";
import { isUuid } from "@team-task-board/validation";
import { NextResponse, type NextRequest } from "next/server";
import { authResponse } from "@/platform/auth/auth-response";
import { findActiveEmployeeSession } from "@/platform/auth/find-active-employee-session";
import { registerEmployee, type Registration } from "@/platform/employees/register-employee";

export const login = () => NextResponse.json({ message: "ログインしてください。" }, { status: 401 });
export const forbidden = () => NextResponse.json({ message: "社員管理は会社管理者のみ利用できます。" }, { status: 403 });

const invalid = () => NextResponse.json({ message: "登録内容を確認してください。" }, { status: 400 });
type ReadRegistration = (request: NextRequest) => Promise<Registration | NextResponse | null>;

export function registrationResponse(request: NextRequest, read: ReadRegistration) {
  return authResponse(async () => {
    const token = request.cookies.get(EMPLOYEE_SESSION_COOKIE_NAME)?.value;
    const viewer = await findActiveEmployeeSession(token);
    if (!viewer) return login();
    const site = request.headers.get("sec-fetch-site");
    if (!viewer.isCompanyAdmin || (site && site !== "same-origin")) return forbidden();
    const operationId = request.headers.get("idempotency-key");
    if (!isUuid(operationId)) return invalid();
    const input = await read(request);
    if (input instanceof NextResponse) return input;
    if (!input) return invalid();

    const result = await registerEmployee(token, viewer, input, operationId);
    if (typeof result === "object") {
      const lines = "rows" in input ? result.duplicateLines : undefined;
      return NextResponse.json({ code: "employee_code_taken", lines }, { status: 409 });
    }
    switch (result) {
      case "login": return login();
      case "forbidden": return forbidden();
      case "reused": return NextResponse.json({ code: "operation_reused" }, { status: 409 });
      case "created": return new NextResponse(null, { status: 204 });
      case "replayed": return new NextResponse(null, { status: 204, headers: { "Idempotency-Replayed": "true" } });
    }
  });
}
