import { NextResponse, type NextRequest } from "next/server";
import { parseGrantChange } from "@team-task-board/board-contracts/team-creation-grants";
import { withEmployeeSession } from "../../../platform/with-employee-session";
import { changeTeamCreationGrant, listTeamCreationGrants } from "../../../teams/manage-team-creation-grants";

const forbidden = () => NextResponse.json({ message: "現在の社員では権限を管理できません。" }, { status: 403 });

export function GET(request: NextRequest) {
  return withEmployeeSession(request, "チーム作成権限", async viewer => {
    const result = await listTeamCreationGrants(viewer);
    return result ? NextResponse.json(result) : forbidden();
  });
}

export function PATCH(request: NextRequest) {
  return withEmployeeSession(request, "チーム作成権限", async viewer => {
    const site = request.headers.get("sec-fetch-site");
    if (!viewer.isCompanyAdmin || (site && site !== "same-origin")) return forbidden();
    const isJson = request.headers.get("content-type")?.split(";")[0].trim().toLowerCase() === "application/json";
    const change = isJson && parseGrantChange(await request.json().catch(() => null));
    if (!change) return NextResponse.json({ message: "変更内容を確認してください。" }, { status: 400 });
    switch (await changeTeamCreationGrant(viewer, change)) {
      case "forbidden": return forbidden();
      case "missing": return NextResponse.json({ message: "社員が見つかりません。" }, { status: 404 });
      case "conflict": return NextResponse.json({ message: "権限が変わりました。最新の一覧を確認してください。" }, { status: 409 });
      case "saved": return new NextResponse(null, { status: 204 });
    }
  });
}
