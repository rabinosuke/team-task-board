import { pgTable, primaryKey, text, uuid } from "drizzle-orm/pg-core";
import { employees } from "./accounts";

// 管理履歴の閲覧権限を広げず、登録が確定した操作だけを照合する。
export const employeeRegistrationOperations = pgTable("employee_registration_ops", {
  actorEmployeeId: uuid("actor_employee_id").notNull().references(() => employees.id),
  operationId: uuid("operation_id").notNull(),
  operationHash: text("operation_hash").notNull(),
}, t => [primaryKey({ columns: [t.actorEmployeeId, t.operationId] })]);
