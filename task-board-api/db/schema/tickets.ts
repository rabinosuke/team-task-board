import { WORK_STATUSES } from "@team-task-board/board-contracts/tickets";
// DBに登録できる値の条件をSQLで記述するために使う。
import { sql } from "drizzle-orm";

// PostgreSQLのテーブルやカラム、制約を定義する関数。
import {
  check,      // 登録できる値の条件を設定する。
  date,       // 日付。チケットの期限に使用する。
  foreignKey, // 複数のカラムを組み合わせた外部キーを設定する。
  integer,    // 整数。チケット番号に使用する。
  pgEnum,     // 申請状態・作業フェーズの区分を定義する。
  pgTable,    // テーブルを定義する。
  text,       // 文字列。タイトルや説明に使用する。
  timestamp,  // 日時。作成日時や更新日時に使用する。
  unique,     // 同じ値の重複登録を防ぐ。
  uuid,       // チケットIDやチームIDなどに使用する。
} from "drizzle-orm/pg-core";

// 外部キーの参照先となる既存のテーブル定義を読み込む。
import { teams, teamMemberships } from "./teams";


// チケットの起票申請の状態を定義する。
export const ticketApprovalStatus = pgEnum("ticket_approval_status", [
  "not_required", // 承認不要
  "pending",      // 承認待ち
  "returned",     // 差し戻し
  "approved",     // 承認済み
  "withdrawn",    // 取り下げ済み
  "rejected",     // 却下
]);

// チケットの作業フェーズを定義する。
// ボード画面の列に対応する。
export const ticketWorkStatus = pgEnum("ticket_work_status", WORK_STATUSES);

// チケットを1件につき1行保存するテーブル。
export const tickets = pgTable(
  "tickets",
  {
    // チケットの内部ID。
    // 登録時にPostgreSQLがUUIDを自動発行する。
    id: uuid("id").defaultRandom().primaryKey(),

    // このチケットが所属するチームのID。
    // チームテーブルに存在するIDだけ登録できる。
    teamId: uuid("team_id")
      .notNull()
      .references(() => teams.id),

    // チーム内で使用するチケット番号。
    ticketNo: integer("ticket_no").notNull(),
    // チケットを起票した社員のID。
    // 承認が必要な場合は、起票を申請した社員のIDを保存する。
    createdByEmployeeId: uuid("created_by_employee_id").notNull(),

    // チケットの作業を担当する社員のID。
    // 未割当のチケットも作成できるようにNULLを許可する。
    assigneeEmployeeId: uuid("assignee_employee_id"),
    // チケットのタイトル。ボードのカードにも表示する。
    // 必須項目なのでNULLを禁止する。
    title: text("title").notNull(),
    // チケットの詳細な作業内容。
    // 説明を入力せずに登録することもできる。
    description: text("description"),
    // チケットの作業期限。
    // 時刻は不要なので日付だけを保存する。
    // TypeScript側では「2026-12-31」のような文字列で扱う。

    dueOn: date("due_on", { mode: "string" }),
    // チケットの申請状態。
    // 承認不要・承認待ち・承認済みなどの状態を保存する。
    approvalStatus: ticketApprovalStatus("approval_status").notNull(),

    // チケットの作業フェーズ。
    // 承認待ちなど、まだ作業を開始できない場合はNULLにする。
    workStatus: ticketWorkStatus("work_status"),

    // チケットを完了にした日時。
    // 完了から14日経過したかどうかの判定に使用する。
    // 作業中などに戻した場合はNULLに戻す。
    completedAt: timestamp("completed_at", { withTimezone: true }),

    // チケットをアーカイブした日時。
    // NULLの場合はアーカイブされていない状態。
    archivedAt: timestamp("archived_at", { withTimezone: true }),

    // チケットの作成日時。
    // 新規登録時にPostgreSQLが現在日時を設定する。
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),

    // チケットの最終更新日時。
    // 新規登録時とDrizzle経由の更新時に現在日時を設定する。
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => sql`now()`),
  },
  (table) => [
    // 同じチーム内でチケット番号が重複することを防ぐ。
    unique().on(table.teamId, table.ticketNo),
    // タイトルが空文字の場合は登録・更新を禁止する。
    check(
      "tickets_title_not_empty",
      sql`char_length(${table.title}) > 0`,
    ),
    // 申請状態と作業フェーズの組み合わせを制限する。
    // 承認不要・承認済みの場合は作業フェーズを必須にする。
    // それ以外の場合は作業フェーズをNULLにする。
    check(
      "tickets_approval_work_status_check",
      sql`
        (
          ${table.approvalStatus} IN ('not_required', 'approved')
          AND ${table.workStatus} IS NOT NULL
        )
        OR
        (
          ${table.approvalStatus} IN ('pending', 'returned', 'withdrawn', 'rejected')
          AND ${table.workStatus} IS NULL
        )
      `,
    ),
    // 作業フェーズと完了日時の整合性をチェックする。
    // 完了の場合は完了日時を必須にする。
    // 完了以外の場合は完了日時をNULLにする。
    check(
      "tickets_completed_at_check",
      sql`
        CASE
          WHEN ${table.workStatus} = 'done'
            THEN ${table.completedAt} IS NOT NULL
          ELSE ${table.completedAt} IS NULL
        END
      `,
    ),

    // 起票者とチームの組み合わせが所属テーブルに存在することを保証する。
    foreignKey({
      // 外部キー制約の名前。
      name: "tickets_creator_membership_fk",

      // チケットテーブル側のカラム。
      columns: [table.teamId, table.createdByEmployeeId],

      // チーム所属テーブル側の参照先カラム。
      foreignColumns: [teamMemberships.teamId, teamMemberships.employeeId],
    }),
    // 担当者とチームの組み合わせが所属テーブルに存在することを保証する。
    // 担当者がNULLの場合は未割当として許可する。
    foreignKey({
      // 外部キー制約の名前。
      name: "tickets_assignee_membership_fk",

      // チケットテーブル側のカラム。
      columns: [table.teamId, table.assigneeEmployeeId],

      // チーム所属テーブル側の参照先カラム。
      foreignColumns: [teamMemberships.teamId, teamMemberships.employeeId],
    }),
  ],
);
