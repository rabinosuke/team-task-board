import { isUuid } from "@team-task-board/validation";
import { invalidOperation } from "../../../../../../../tickets/ticket-operation";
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

    const operationId = request.headers.get("Idempotency-Key");
    if (!isUuid(operationId)) return NextResponse.json({ message: invalidOperation }, { status: 400 });

    const form = await request.formData().catch(() => null);
    if (!form || !form.has("attachments") || Array.from(form.keys()).some((key) => key !== "attachments" && key !== "fileNameEncoding")) {
      return NextResponse.json({ message: "追加するファイルを選んでください。" }, { status: 400 });
    }
    const checked = await validateAttachments(form);
    if (!checked.ok) return NextResponse.json({ message: checked.message }, { status: 400 });

    const result = await changeTicketAttachments(employee, teamId, ticketId, {
      type: "add", operationId, attachments: checked.attachments,
    });
    return result === "forbidden" ? forbidden() : result;
  });
}
