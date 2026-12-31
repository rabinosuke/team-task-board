import { EMPLOYEE_SESSION_COOKIE_NAME } from "@team-task-board/contracts/auth";
import { invitationSentAtHeader, parseInvitationChange } from "@team-task-board/contracts/invitations";
import { NextResponse, type NextRequest } from "next/server";
import { authResponse } from "@/platform/auth/auth-response";
import { findActiveEmployeeSession } from "@/platform/auth/find-active-employee-session";
import { inviteEmployee, listInvitations } from "@/platform/employees/invitations";
import { forbidden, login } from "../registration-request";

export function GET(request: NextRequest) {
  return authResponse(async () => {
    const result = await listInvitations(request.cookies.get(EMPLOYEE_SESSION_COOKIE_NAME)?.value);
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
    const isJson = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === "application/json";
    const change = isJson ? parseInvitationChange(await request.json().catch(() => null)) : null;
    if (!change) return new NextResponse(null, { status: 400 });
    const result = await inviteEmployee(token, viewer, change);
    if (typeof result === "object") {
      return new NextResponse(null, { status: 204, headers: { [invitationSentAtHeader]: result.invitedAt } });
    }
    switch (result) {
      case "login": return login();
      case "forbidden": return forbidden();
      case "missing": return new NextResponse(null, { status: 404 });
      case "changed": return new NextResponse(null, { status: 409 });
    }
  });
}
