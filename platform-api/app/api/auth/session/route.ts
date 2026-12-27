import { authResponse } from "@/platform/auth/auth-response";
import { EMPLOYEE_SESSION_COOKIE_NAME } from "@team-task-board/contracts/auth";
import { NextResponse, type NextRequest } from "next/server";
import { findActiveEmployeeSession } from "@/platform/auth/find-active-employee-session";

export function GET(request: NextRequest) {
  return authResponse(async () => {
    const token = request.cookies.get(EMPLOYEE_SESSION_COOKIE_NAME)?.value;
    const authenticated = (await findActiveEmployeeSession(token)) !== null;
    return NextResponse.json({ authenticated }, { status: authenticated ? 200 : 401 });
  });
}
