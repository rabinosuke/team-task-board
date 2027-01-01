import { BOARD_SORT_ORDERS } from "@team-task-board/board-contracts/tickets";
import { foreignKey, pgEnum, pgTable, primaryKey, timestamp, uuid } from "drizzle-orm/pg-core";
import { teamMemberships } from "./teams";

export const boardSortOrder = pgEnum("board_sort_order", BOARD_SORT_ORDERS);

// 社員ごと・チームごとに1件。同じ所属行への再加入では表示設定を引き継ぐ。
export const boardPreferences = pgTable("board_preferences", {
  teamId: uuid("team_id").notNull(),
  employeeId: uuid("employee_id").notNull(),
  sortOrder: boardSortOrder("sort_order").notNull(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
}, table => [
  primaryKey({ columns: [table.teamId, table.employeeId] }),
  foreignKey({
    name: "board_preferences_membership_fk",
    columns: [table.teamId, table.employeeId],
    foreignColumns: [teamMemberships.teamId, teamMemberships.employeeId],
  }),
]);
