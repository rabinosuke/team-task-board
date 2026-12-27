import { authResponse } from "@/platform/auth/auth-response";
import { EMPLOYEE_SESSION_COOKIE_NAME, type EmployeeSessionResponse } from "@team-task-board/contracts/auth";
import { NextResponse, type NextRequest } from "next/server";
import { findActiveEmployeeSession } from "@/platform/auth/find-active-employee-session";

export function GET(request: NextRequest) {
  return authResponse(async () => {
    const token = request.cookies.get(EMPLOYEE_SESSION_COOKIE_NAME)?.value;
    const viewer = await findActiveEmployeeSession(token);
    if (!viewer) return NextResponse.json({ message: "ログインしてください。" }, { status: 401 });
    return NextResponse.json({ viewer } satisfies EmployeeSessionResponse);
  });
}
