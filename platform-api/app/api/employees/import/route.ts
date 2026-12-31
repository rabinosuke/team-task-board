import { csvByteLimit, parseEmployeeCsv } from "@team-task-board/contracts/employees";
import { isUuid } from "@team-task-board/validation";
import { NextResponse, type NextRequest } from "next/server";
import { registrationResponse } from "../registration-request";

// Content-Lengthのない送信でも、上限を超えたデータをため込まない。
async function readCsv(request: NextRequest) {
  const reader = request.body?.getReader();
  if (!reader) return new Uint8Array();
  const bytes = new Uint8Array(csvByteLimit);
  let length = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return bytes.subarray(0, length);
      if (length + value.byteLength > csvByteLimit) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, length);
      length += value.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
}

export function POST(request: NextRequest) {
  return registrationResponse(request, async req => {
    const viewer = req.headers.get("x-expected-viewer-employee-id");
    if (!isUuid(viewer) || req.headers.get("content-type")?.split(";")[0].trim().toLowerCase() !== "text/csv") return null;
    const bytes = await readCsv(req);
    if (!bytes) return NextResponse.json({ code: "csv_too_large" }, { status: 413 });
    const { rows, issues } = parseEmployeeCsv(bytes);
    if (issues.length) return NextResponse.json({ code: "invalid_csv", issues }, { status: 400 });
    return { expectedViewerEmployeeId: viewer.toLowerCase(), rows };
  });
}
