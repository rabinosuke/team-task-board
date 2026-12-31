import { and, eq, sql } from "drizzle-orm";
import { normalizeEmployeeCode } from "@team-task-board/contracts/employees";
import { getDb } from "@team-task-board/db-client";
import { readSnapshot } from "@team-task-board/db-client/read-snapshot";
import { companies, employees } from "@/db/schema/accounts";

export async function findEmployeeForLogin(companyCode: string, employeeCode: string) {
  return getDb().transaction(async tx => {
    const selectEmployee = () => tx
      .select({
        employeeId: employees.id,
        passwordHash: employees.passwordHash,
        activatedAt: employees.activatedAt,
      })
      .from(employees)
      .innerJoin(companies, eq(employees.companyId, companies.id));

    // 以前から表記の違うIDを使い分けている社員には、従来の完全一致を優先する。
    const company = eq(companies.companyCode, companyCode);
    const [exact] = await selectEmployee().where(and(company, eq(employees.employeeCode, employeeCode))).limit(1);
    if (exact) return exact;

    // 完全一致がない場合だけ、会社内でNFCが一意のときに限り表記違いを受け付ける。
    const matches = await selectEmployee().where(and(company,
      sql`normalize(${employees.employeeCode}, NFC) = ${normalizeEmployeeCode(employeeCode)}`,
    )).limit(2);
    return matches.length === 1 ? matches[0] : null;
  }, readSnapshot);
}
