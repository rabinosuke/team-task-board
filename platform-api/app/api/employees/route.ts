import { EMPLOYEE_SESSION_COOKIE_NAME } from "@team-task-board/contracts/auth";
import { parseEmployeeRegistration } from "@team-task-board/contracts/employees";
import { NextResponse, type NextRequest } from "next/server";
import { authResponse } from "@/platform/auth/auth-response";
import { listEmployees } from "@/platform/employees/list-employees";
import { forbidden, login, registrationResponse } from "./registration-request";

export function GET(request: NextRequest) {
  return authResponse(async () => {
    const result = await listEmployees(request.cookies.get(EMPLOYEE_SESSION_COOKIE_NAME)?.value);
    if (!result) return login();
    return result === "forbidden" ? forbidden() : NextResponse.json(result);
  });
}

export function POST(request: NextRequest) {
  return registrationResponse(request, async req => {
    const isJson = req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === "application/json";
    return isJson ? parseEmployeeRegistration(await req.json().catch(() => null)) : null;
  });
}
