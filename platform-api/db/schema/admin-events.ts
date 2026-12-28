import { sql } from "drizzle-orm";
import { check, foreignKey, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { companies, employees, operators } from "./accounts";
import { teams } from "../../../task-board-api/db/schema/teams";

// 共通の管理操作履歴。各APIは業務データの更新と同じトランザクションで追記する。
export const adminEvents = pgTable("admin_events", {
  id: uuid("id").primaryKey().defaultRandom(),
  companyId: uuid("company_id").notNull().references(() => companies.id),
  teamId: uuid("team_id"),
  targetEmployeeId: uuid("target_employee_id"),
  actorOperatorId: uuid("actor_operator_id").references(() => operators.id),
  actorEmployeeId: uuid("actor_employee_id"),
  eventType: text("event_type").notNull(),
  occurredAt: timestamp("occurred_at", { withTimezone: true }).notNull().defaultNow(),
  beforeValues: jsonb("before_values"),
  afterValues: jsonb("after_values"),
}, t => [
  check("admin_events_single_actor", sql`num_nonnulls(${t.actorEmployeeId}, ${t.actorOperatorId}) = 1`),
  foreignKey({
    name: "admin_events_company_team_fk",
    columns: [t.companyId, t.teamId], foreignColumns: [teams.companyId, teams.id],
  }),
  foreignKey({
    name: "admin_events_company_target_fk",
    columns: [t.companyId, t.targetEmployeeId], foreignColumns: [employees.companyId, employees.id],
  }),
  foreignKey({
    name: "admin_events_company_actor_fk",
    columns: [t.companyId, t.actorEmployeeId], foreignColumns: [employees.companyId, employees.id],
  }),
]);
