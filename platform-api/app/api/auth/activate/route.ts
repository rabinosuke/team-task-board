import { validInitialPassword } from "@team-task-board/contracts/invitations";
import { NextResponse } from "next/server";
import { activateEmployee } from "@/platform/auth/activate-employee";
import { authResponse } from "@/platform/auth/auth-response";
import { isSessionToken } from "@/platform/auth/session-token";

export function POST(request: Request) {
  return authResponse(async () => {
    const site = request.headers.get("sec-fetch-site");
    if (site && site !== "same-origin") return new NextResponse(null, { status: 403 });
    const isJson = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === "application/json";
    const body: unknown = isJson ? await request.json().catch(() => null) : null;
    if (!body || typeof body !== "object" || Object.keys(body).length !== 3 ||
        !("token" in body) || !isSessionToken(body.token) ||
        !("password" in body) || !validInitialPassword(body.password) ||
        !("confirmation" in body) || body.confirmation !== body.password) return new NextResponse(null, { status: 400 });
    const activated = await activateEmployee(body.token, body.password);
    return new NextResponse(null, { status: activated ? 204 : 410 });
  });
}
