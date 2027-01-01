import { NextResponse } from "next/server";
import { validNewPassword, type PasswordPurpose } from "@team-task-board/contracts/password";
import { authResponse } from "@/platform/auth/auth-response";
import { isSessionToken } from "@/platform/auth/session-token";
import { setEmployeePassword } from "@/platform/auth/set-employee-password";

// 公開元はメールの設定と共通にする。リクエストのHostからは決めない。
function sameOrigin(headers: Headers) {
  const site = headers.get("sec-fetch-site");
  const origin = headers.get("origin");
  if (site !== null && site !== "same-origin") return false;
  if (origin === null) return site === "same-origin";
  const configured = process.env.INVITATION_ORIGIN;
  if (!configured || origin === "null") return false;
  try {
    return origin === new URL(configured).origin;
  } catch {
    return false;
  }
}

export function passwordRequest(request: Request, run: (body: unknown) => Promise<NextResponse>) {
  return authResponse(async () => {
    if (!sameOrigin(request.headers)) return new NextResponse(null, { status: 403 });
    const isJson = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === "application/json";
    if (!isJson) return new NextResponse(null, { status: 400 });
    return run(await request.json().catch(() => null));
  });
}

export function setPassword(request: Request, purpose: PasswordPurpose) {
  return passwordRequest(request, async body => {
    if (!body || typeof body !== "object" || Object.keys(body).length !== 3 ||
        !("token" in body) || !isSessionToken(body.token) ||
        !("password" in body) || !validNewPassword(body.password) ||
        !("confirmation" in body) || body.confirmation !== body.password) return new NextResponse(null, { status: 400 });
    const saved = await setEmployeePassword(purpose, body.token, body.password);
    return new NextResponse(null, { status: saved ? 204 : 410 });
  });
}
