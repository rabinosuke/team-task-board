import { isUuid } from "@team-task-board/validation";

export type DirectoryEmployee = { employeeId: string; employeeCode: string; name: string };
export type EmployeeDirectory = { viewerEmployeeId: string; employees: DirectoryEmployee[] };

export function readEmployeeDirectory(value: unknown): EmployeeDirectory {
  return readDirectory(value, readDirectoryEmployee);
}

export function readDirectoryEmployee(row: unknown): DirectoryEmployee | null {
  if (!row || typeof row !== "object" || !("employeeId" in row) || !isUuid(row.employeeId) ||
      !("employeeCode" in row) || typeof row.employeeCode !== "string" || !row.employeeCode.trim() ||
      !("name" in row) || typeof row.name !== "string") return null;
  return { employeeId: row.employeeId.toLowerCase(), employeeCode: row.employeeCode, name: row.name };
}

export function readDirectory<T extends DirectoryEmployee>(value: unknown, read: (row: unknown) => T | null) {
  const invalid = () => new Error("社員一覧の応答が正しくありません。");
  if (!value || typeof value !== "object" ||
      !("viewerEmployeeId" in value) || !isUuid(value.viewerEmployeeId) ||
      !("employees" in value) || !Array.isArray(value.employees)) throw invalid();
  const viewerEmployeeId = value.viewerEmployeeId.toLowerCase();
  const ids = new Set<string>();
  const codes = new Set<string>();
  const employees = value.employees.map((item: unknown) => {
    const row = read(item);
    if (!row || ids.has(row.employeeId) || codes.has(row.employeeCode)) throw invalid();
    ids.add(row.employeeId);
    codes.add(row.employeeCode);
    return row;
  });
  if (!ids.has(viewerEmployeeId)) throw invalid();
  return { viewerEmployeeId, employees };
}

export {
  hasInvisibleCodeCharacter, hasVisibleText, invisibleEmployeeCharacterPattern,
  normalizeEmployeeCode, parseEmployeeRegistration, validateRegistration,
} from "./employee-registration.ts";
export type { EmployeeRegistration, RegistrationErrors, RegistrationFields } from "./employee-registration.ts";

export {
  csvByteLimit, csvHeader, csvMessages, csvRowLimit, parseEmployeeCsv, readCsvConflicts, readCsvErrors, registeredCodeIssues,
} from "./employee-csv.ts";
export type { CsvIssue, CsvPreview, CsvRow } from "./employee-csv.ts";
