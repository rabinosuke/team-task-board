import { NextResponse, type NextRequest } from "next/server";
import { parseMembershipChange } from "@team-task-board/board-contracts/members";
import { changeResponse } from "../../../../../teams/change-response";
import { changeTeamMembership } from "../../../../../teams/change-team-membership";
import { getTeamMembers } from "../../../../../teams/get-team-members";
import { withTeamAccess } from "../../../../../teams/with-team-access";

type Context = { params: Promise<{ teamId: string }> };
const forbidden = () => NextResponse.json({ message: "現在の社員ではメンバーを管理できません。" }, { status: 403 });

export function GET(request: NextRequest, { params }: Context) {
  return withTeamAccess<NextResponse>(request, params, "メンバー管理", async (employee, team) => {
    if (team.role !== "leader") return forbidden();
    const result = await getTeamMembers(employee, team.teamId);
    if (result === "forbidden") return forbidden();
    return result && NextResponse.json(result);
  });
}

export function PATCH(request: NextRequest, { params }: Context) {
  return withTeamAccess<NextResponse>(request, params, "メンバー管理", async (employee, team) => {
    const site = request.headers.get("sec-fetch-site");
    if (team.role !== "leader" || (site && site !== "same-origin")) return forbidden();
    const input = parseMembershipChange(await request.json().catch(() => null));
    if (!input) return NextResponse.json({ message: "画面を再読み込みしてください。" }, { status: 400 });
    const result = await changeTeamMembership(employee, team.teamId, input);
    switch (result) {
      case "missing": return null;
      case "forbidden": return forbidden();
      case "invalid": return NextResponse.json({ message: "追加候補から選択してください。" }, { status: 400 });
      case "inactive": return NextResponse.json({ message: "利用開始後にリーダーに変更できます。" }, { status: 409 });
      case "last-leader": return NextResponse.json({ message: "先に別のメンバーをリーダーにしてください。" }, { status: 409 });
      case "handoff": return NextResponse.json({ message: "担当チケットを引き継いでください。" }, { status: 409 });
      case "conflict": return NextResponse.json({ message: "所属または設定が変わりました。最新の一覧を確認してください。" }, { status: 409 });
      case "saved":
        // 自分の管理権限を失った後は社員一覧を返さない。
        if ((input.action === "remove" || input.action === "demote") && input.employeeId === employee.employeeId) {
          return new NextResponse(null, { status: 204 });
        }
        return changeResponse("saved", async () => {
          const latest = await getTeamMembers(employee, team.teamId);
          return latest === "forbidden" ? null : latest;
        });
    }
  });
}
