import { asc, eq } from "drizzle-orm";
import { getDb } from "@team-task-board/db-client";
import { readSnapshot } from "@team-task-board/db-client/read-snapshot";
import type { EmployeeDirectory } from "@team-task-board/contracts/employees";
import { employees } from "@/db/schema/accounts";
import { findActiveEmployeeSession } from "../auth/find-active-employee-session";

export function listEmployees(token: string | undefined): Promise<EmployeeDirectory | "forbidden" | null> {
  return getDb().transaction(async tx => {
    const viewer = await findActiveEmployeeSession(token, tx);
    if (!viewer) return null;
    if (!viewer.isCompanyAdmin) return "forbidden";
    const rows = await tx.select({
      employeeId: employees.id, employeeCode: employees.employeeCode, name: employees.fullName,
    }).from(employees).where(eq(employees.companyId, viewer.companyId))
      .orderBy(asc(employees.employeeCode), asc(employees.id));
    return { viewerEmployeeId: viewer.employeeId, employees: rows };
  }, readSnapshot);
}
