import { NextResponse, type NextRequest } from "next/server";
import { withTeamAccess } from "../../../../../../../../teams/with-team-access";
import { getTicketAttachment } from "../../../../../../../../tickets/get-ticket-attachment";

type AttachmentParams = { teamId: string; ticketId: string; attachmentId: string };

// GET /api/teams/{teamId}/tickets/{ticketId}/attachments/{attachmentId}
export function GET(request: NextRequest, { params }: { params: Promise<AttachmentParams> }) {
  return withTeamAccess<NextResponse>(request, params, "添付資料", async (employee, team) => {
    const { ticketId, attachmentId } = await params;
    const file = await getTicketAttachment(employee, team.teamId, ticketId, attachmentId);
    if (!file) return null;

    // 日本語のファイル名を保ち、ブラウザ内で実行せずダウンロードさせる。
    const name = encodeURIComponent(file.fileName).replace(/['()*]/g, (char) =>
      "%" + char.charCodeAt(0).toString(16).toUpperCase(),
    );
    return new NextResponse(file.bytes, {
      headers: {
        "Content-Type": "application/octet-stream",
        "Content-Disposition": `attachment; filename*=UTF-8''${name}`,
        "X-Content-Type-Options": "nosniff",
      },
    });
  }, "添付資料が見つかりません。");
}
