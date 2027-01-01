import { parseTeamCreation, teamNameHint } from "@team-task-board/board-contracts/teams";
import { NextResponse, type NextRequest } from "next/server";
import { withEmployeeSession } from "../../../platform/with-employee-session";
import { createTeam } from "../../../teams/create-team";
import { getTeamList } from "../../../teams/get-team-list";

export function GET(request: NextRequest) {
  return withEmployeeSession(request, "チーム一覧", async employee =>
    NextResponse.json(await getTeamList(employee)));
}

function forbidden() {
  return NextResponse.json({ message: "チームを作成できません。ログイン状態と権限を確認してください。" }, { status: 403 });
}

export function POST(request: NextRequest) {
  return withEmployeeSession(request, "チーム作成結果", async viewer => {
    const site = request.headers.get("sec-fetch-site");
    if (site !== null && site !== "same-origin") return forbidden();
    const isJson = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === "application/json";
    const input = isJson && parseTeamCreation(await request.json().catch(() => null), request.headers.get("Idempotency-Key"));
    if (!input) return NextResponse.json({ message: teamNameHint }, { status: 400 });

    const result = await createTeam(viewer, input);
    if (result.status === "forbidden") return forbidden();
    if (result.status === "conflict") {
      return NextResponse.json({ message: "同じ操作がすでに受け付けられています。" }, { status: 409 });
    }
    const response = NextResponse.json({
      teamId: result.teamId, name: input.name, viewerEmployeeId: viewer.employeeId, operationId: input.operationId,
    }, { status: 201 });
    if (result.replayed) response.headers.set("Idempotency-Replayed", "true");
    return response;
  });
}
