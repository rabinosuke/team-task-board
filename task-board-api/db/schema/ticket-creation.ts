// SQLを直接記述するために使用する。
import { MAX_ATTACHMENT_BYTES } from "@team-task-board/board-contracts/attachments";
import { sql } from "drizzle-orm";

// PostgreSQLのテーブルやカラムを定義する関数。
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
  uniqueIndex,
} from "drizzle-orm/pg-core";

// 外部キーの参照先となるテーブルを読み込む。
import { employees } from "../../../platform-api/db/schema/accounts";
import { teamMemberships } from "./teams";
import { tickets } from "./tickets";

// 1. メンバーの個別権限テーブル。
export const teamMemberPermissions = pgTable(
  "team_member_permissions",
  {
    // チームID。
    teamId: uuid("team_id").notNull(),

    // 社員ID。
    employeeId: uuid("employee_id").notNull(),

    // 個別に許可された操作。
    // create_direct：直接起票、approve：起票申請の承認・差し戻し・却下
    // change_status：ステータス変更
    // archive：アーカイブと解除
    // edit：チケット編集と添付追加、delete_attachment：添付削除
    // assign：割り振り、reassign：引き継ぎ、unassign：未割当に戻す
    permissionCode: text("permission_code").notNull(),
  },
  (table) => [
    // 同じ社員に同じ権限を二重登録させない。
    primaryKey({
      columns: [
        table.teamId,
        table.employeeId,
        table.permissionCode,
      ],
    }),

    // チームと社員の組み合わせが
    // 所属テーブルに存在することを確認する。
    foreignKey({
      name: "team_member_permissions_membership_fk",
      columns: [
        table.teamId,
        table.employeeId,
      ],
      foreignColumns: [
        teamMemberships.teamId,
        teamMemberships.employeeId,
      ],
    }),
  ],
);

// 2. チケットの操作履歴テーブル。
export const ticketEvents = pgTable(
  "ticket_events",
  {
    // 履歴ID。
    id: uuid("id").defaultRandom().primaryKey(),

    // 操作対象のチケットID。
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id),

    // 操作した社員のID。
    actorEmployeeId: uuid("actor_employee_id")
      .notNull()
      .references(() => employees.id),

    // 操作の種類。
    // created：直接起票
    // requested / returned / resubmitted：起票申請・差し戻し・再提出
    // approved / withdrawn / rejected：承認・取り下げ・却下
    // status_changed：ステータス変更
    // archived / unarchived：アーカイブと解除
    // edited：公開後のタイトル・説明・期限の編集
    // attachment_added / attachment_deleted：公開後の添付追加・削除
    // claimed / assigned / reassigned / unassigned：担当者の変更
    eventType: text("event_type").notNull(),

    // 操作日時。
    occurredAt: timestamp("occurred_at", {
      withTimezone: true,
    })
      .notNull()
      .defaultNow(),

    // 変更前のデータ。
    beforeValues: jsonb("before_values"),

    // 変更後のデータ。
    afterValues: jsonb("after_values"),

    // 差し戻し・却下などの理由。
    reason: text("reason"),

    // 起票と添付追加の再送判定に使用。従来の履歴と他の操作は両方 NULL。
    operationId: uuid("operation_id"),
    operationHash: text("operation_hash"),
  },
  (table) => [
    check("ticket_events_operation_pair", sql`(${table.operationId} IS NULL) = (${table.operationHash} IS NULL)`),
    uniqueIndex("ticket_events_actor_operation_idx")
      .on(table.actorEmployeeId, table.operationId)
      .where(sql`${table.operationId} IS NOT NULL`),

    // チケットごとの履歴を検索しやすくする。
    index("ticket_events_ticket_time_idx").on(
      table.ticketId,
      table.occurredAt,
    ),
  ],
);

// 3. 添付資料テーブル。
export const ticketAttachments = pgTable(
  "ticket_attachments",
  {
    // 添付資料ID。
    id: uuid("id").defaultRandom().primaryKey(),

    // 添付先のチケットID。
    ticketId: uuid("ticket_id")
      .notNull()
      .references(() => tickets.id),

    // 添付した社員のID。
    uploadedByEmployeeId: uuid("uploaded_by_employee_id")
      .notNull()
      .references(() => employees.id),

    // 元のファイル名。
    fileName: text("file_name").notNull(),

    // ファイルの種類。
    mediaType: text("media_type").notNull(),

    // ファイルサイズ（バイト単位）。
    sizeBytes: integer("size_bytes").notNull(),

    // ファイル本体の保存先を特定するキー。
    storageKey: text("storage_key")
      .notNull()
      .unique(),

    // 添付日時。
    uploadedAt: timestamp("uploaded_at", {
      withTimezone: true,
    })
      .notNull()
      .defaultNow(),

    // 削除日時。
    deletedAt: timestamp("deleted_at", {
      withTimezone: true,
    }),
  },
  (table) => [
    // 制約の上限は共有の数値定数から生成する。変更時はマイグレーションも生成する。
    check(
      "ticket_attachments_size_check",
      sql`${table.sizeBytes} BETWEEN 0 AND ${sql.raw(String(MAX_ATTACHMENT_BYTES))}`,
    ),

    // チケットごとの添付資料を検索しやすくする。
    index("ticket_attachments_ticket_idx").on(
      table.ticketId,
    ),
  ],
);
