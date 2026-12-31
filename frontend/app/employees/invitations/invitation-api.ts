import {
  readInvitationDirectory, readInvitationSentAt, type InvitationChange, type InvitationDirectory,
} from "@team-task-board/contracts/invitations";
import { readPart, type AccessChange } from "../employees-api";

const endpoint = "/api/employees/invitations";

export async function loadInvitations(
  signal: AbortSignal, previousViewer: string | undefined, onChange: (reason: AccessChange) => void,
): Promise<InvitationDirectory | "failed" | "denied"> {
  const result = await readPart(endpoint, AbortSignal.any([signal, AbortSignal.timeout(15000)]), readInvitationDirectory);
  if (!result || signal.aborted) return "failed";
  if (typeof result === "string") {
    onChange(result);
    return "denied";
  }
  if (previousViewer && previousViewer !== result.viewerEmployeeId) onChange("changed");
  return result;
}

export async function sendInvitation(input: InvitationChange, signal: AbortSignal) {
  try {
    const response = await fetch(endpoint, {
      method: "POST", cache: "no-store", redirect: "error", signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
      headers: { "Content-Type": "application/json" }, body: JSON.stringify(input),
    });
    switch (response.status) {
      case 204: {
        const invitedAt = readInvitationSentAt(response.headers);
        return invitedAt && invitedAt !== input.target.invitedAt ? { invitedAt } : "inviteUnknown";
      }
      case 401: return "login";
      case 403: return "forbidden";
      case 400: case 404: case 409: return "inviteChanged";
    }
  } catch {
    // 送信済みの可能性がある。最新の一覧だけを取得し、POSTは繰り返さない。
  }
  return "inviteUnknown";
}
