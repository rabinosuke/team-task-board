import { sql } from "drizzle-orm";
import { employees } from "@/db/schema/accounts";

// ログイン・ボードのemployee_activationと同じ条件を、認証情報を返さずに判定する。
export const employeeIsActive = sql<boolean>`(
  ${employees.activatedAt} is not null and nullif(${employees.passwordHash}, '') is not null
)`;
