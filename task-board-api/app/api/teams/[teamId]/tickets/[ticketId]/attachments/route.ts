import { NextResponse, type NextRequest } from "next/server";
import { changeTicketAttachments, getAttachmentPermissions } from "../../../../../../../tickets/change-ticket-attachments";
import { validateAttachments } from "../../../../../../../tickets/validate-attachments";
import { withTicketChange } from "../../../../../../../tickets/with-ticket-change";

const forbidden = () => NextResponse.json({ message: "添付資料を追加できません。" }, { status: 403 });

export function POST(
  request: NextRequest,
  { params }: { params: Promise<{ teamId: string; ticketId: string }> },
) {
  return withTicketChange(request, params, async (employee, teamId, ticketId) => {
    const permissions = await getAttachmentPermissions(employee, teamId, ticketId);
    if (!permissions) return "missing";
    if (!permissions.canEdit) return forbidden();

    const form = await request.formData().catch(() => null);
    if (!form || !form.has("attachments") || Array.from(form.keys()).some((key) => key !== "attachments")) {
      return NextResponse.json({ message: "追加するファイルを選んでください。" }, { status: 400 });
    }
    const checked = await validateAttachments(form);
    if (!checked.ok) return NextResponse.json({ message: checked.message }, { status: 400 });

    const result = await changeTicketAttachments(employee, teamId, ticketId, {
      type: "add", attachments: checked.attachments,
    });
    return result === "forbidden" ? forbidden() : result;
  });
}
