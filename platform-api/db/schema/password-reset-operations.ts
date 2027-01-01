import { pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { employees } from "./accounts";

// リンクが使用・失効した後も同じ申込みでは再発行しない。入力したIDや宛先は記録しない。
export const passwordResetOperations = pgTable("password_reset_ops", {
  operationId: uuid("operation_id").primaryKey(),
  employeeId: uuid("employee_id").notNull().references(() => employees.id),
  operationHash: text("operation_hash").notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
});
