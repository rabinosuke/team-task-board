import { NextResponse, type NextRequest } from "next/server";
import { parseSettingsChange } from "@team-task-board/board-contracts/settings";
import { withTeamAccess } from "../../../../../teams/with-team-access";
import { changeResponse } from "../../../../../teams/change-response";
import { getTeamSettings } from "../../../../../teams/get-team-settings";
import { saveTeamSettings } from "../../../../../teams/save-team-settings";

type Context = { params: Promise<{ teamId: string }> };
const forbidden = () => NextResponse.json({ message: "チームリーダーのみ設定できます。" }, { status: 403 });

export function GET(request: NextRequest, { params }: Context) {
  return withTeamAccess<NextResponse>(request, params, "チーム設定", async (employee, team) => {
    if (team.role !== "leader") return forbidden();
    const result = await getTeamSettings(employee, team.teamId);
    if (result === "forbidden") return forbidden();
    return result && NextResponse.json(result);
  });
}

export function PATCH(request: NextRequest, { params }: Context) {
  return withTeamAccess<NextResponse>(request, params, "チーム設定", async (employee, team) => {
    if (team.role !== "leader") return forbidden();
    const site = request.headers.get("sec-fetch-site");
    if (site && site !== "same-origin") {
      return NextResponse.json({ message: "送信元を確認できません。" }, { status: 403 });
    }
    const input: unknown = await request.json().catch(() => null);
    const parsed = parseSettingsChange(input);
    if ("issue" in parsed) {
      const { issue } = parsed;
      // 旧画面は issue を解釈できないため、応答の本文だけでも対処方法を伝える。
      const message = issue.field === "expectedViewerEmployeeId" || issue.field === "version"
        ? "表示が古いため、画面を再読み込みしてください。"
        : "入力内容を確認してください。";
      return NextResponse.json({ issue, message }, { status: 400 });
    }
    const result = await saveTeamSettings(employee, team.teamId, parsed.change);
    if (result === "missing") return null;
    if (result === "forbidden") return forbidden();
    if (result === "viewer-changed") {
      return NextResponse.json({ message: "ログイン中の社員が変わりました。" }, { status: 403 });
    }
    if (typeof result === "object") {
      return NextResponse.json({ issue: result, message: "現在所属する一般メンバーを選んでください。" }, { status: 400 });
    }
    return changeResponse(result === "conflict" ? "conflict" : "saved", async () => {
      const latest = await getTeamSettings(employee, team.teamId);
      return latest === "forbidden" ? null : latest;
    });
  });
}
