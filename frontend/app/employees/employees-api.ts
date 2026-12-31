import {
  readCsvConflicts, readCsvErrors, readEmployeeDirectory, type CsvRow, type DirectoryEmployee, type EmployeeRegistration,
} from "@team-task-board/contracts/employees";
import { readTeamCreationGrants, type GrantChange } from "@team-task-board/board-contracts/team-creation-grants";

export type EmployeeRow = DirectoryEmployee & { canCreateTeam: boolean };
export type Directory = { viewerEmployeeId: string; employees: EmployeeRow[] };
const endpoint = "/api/team-creation-grants";

// 一方の通信断で、他方の認証結果や確認できた本人IDを失わない。
export async function readPart<T>(url: string, signal: AbortSignal, parse: (value: unknown) => T) {
  try {
    const response = await fetch(url, { cache: "no-store", signal });
    if (response.status === 401) return "login" as const;
    if (response.status === 403) return "forbidden" as const;
    return response.status === 200 ? parse(await response.json()) : null;
  } catch {
    return null;
  }
}

export type AccessChange = "login" | "forbidden" | "changed";

export async function loadDirectory(
  signal: AbortSignal, previousViewer: string | undefined, onAccessChange: (reason: AccessChange) => void,
): Promise<Directory | "denied" | "failed"> {
  const timeout = AbortSignal.any([signal, AbortSignal.timeout(15000)]);

  // 両方が揃う前に次の取得が始まっても、先に判明した失効・社員交代を取り消さない。
  async function read<T extends { viewerEmployeeId: string }>(url: string, parse: (value: unknown) => T) {
    const part = await readPart(url, timeout, parse);
    if (signal.aborted) return null;
    if (typeof part === "string") onAccessChange(part);
    else if (part && previousViewer && part.viewerEmployeeId !== previousViewer) onAccessChange("changed");
    return part;
  }

  const [directory, grants] = await Promise.all([
    read("/api/employees", readEmployeeDirectory),
    read(endpoint, readTeamCreationGrants),
  ]);
  if (typeof directory === "string" || typeof grants === "string") return "denied";
  if (!directory || !grants || directory.viewerEmployeeId !== grants.viewerEmployeeId) return "failed";

  // 社員登録の前後のデータが混ざった場合も、片方だけで一覧を表示しない。
  const granted = new Set(grants.grantedEmployeeIds);
  const employees = directory.employees.map(row => ({ ...row, canCreateTeam: granted.has(row.employeeId) }));
  if (employees.filter(row => row.canCreateTeam).length !== granted.size) return "failed";
  return { viewerEmployeeId: directory.viewerEmployeeId, employees };
}

export async function saveGrant(change: GrantChange, signal: AbortSignal) {
  const response = await fetch(endpoint, {
    method: "PATCH", cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
    headers: { "Content-Type": "application/json" }, body: JSON.stringify(change),
  });
  return response.status;
}

async function postRegistration(
  url: string, body: string | ArrayBuffer, headers: Record<string, string>, operationId: string, signal: AbortSignal,
) {
  try {
    const response = await fetch(url, {
      method: "POST", cache: "no-store", signal: AbortSignal.any([signal, AbortSignal.timeout(30000)]),
      headers: { ...headers, "Idempotency-Key": operationId }, body, redirect: "error",
    });
    switch (response.status) {
      case 204: return response.headers.get("Idempotency-Replayed") === "true" ? "replayed" as const : "registered" as const;
      case 401: return "login" as const;
      case 403: return "forbidden" as const;
      case 400: return { kind: "invalid", body: await response.json().catch(() => null) as unknown } as const;
      case 413: return "tooLarge" as const;
      case 409: {
        const body: unknown = await response.json();
        if (body && typeof body === "object" && "code" in body) {
          if (body.code === "employee_code_taken") return { kind: "duplicate", lines: "lines" in body ? body.lines : undefined } as const;
          if (body.code === "operation_reused") return "reused" as const;
        }
      }
    }
  } catch {
    // 送信後の通信断・タイムアウトでは登録が確定している場合がある。
  }
  return "uncertain" as const;
}

export async function postEmployee(input: EmployeeRegistration, operationId: string, signal: AbortSignal) {
  const result = await postRegistration("/api/employees", JSON.stringify(input),
    { "Content-Type": "application/json" }, operationId, signal);
  if (typeof result === "object") return result.kind;
  return result === "tooLarge" ? "invalid" : result;
}

export async function postEmployeeCsv(
  viewer: string, file: { bytes: ArrayBuffer; rows: CsvRow[]; operationId: string }, signal: AbortSignal,
) {
  const result = await postRegistration("/api/employees/import", file.bytes,
    { "Content-Type": "text/csv", "X-Expected-Viewer-Employee-Id": viewer }, file.operationId, signal);
  if (typeof result === "object") {
    if (result.kind === "invalid") return readCsvErrors(result.body, file.rows) ?? "invalid";
    return readCsvConflicts(result.lines, file.rows) ?? "uncertain";
  }
  return result;
}
