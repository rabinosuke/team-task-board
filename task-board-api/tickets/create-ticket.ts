import { randomUUID } from "node:crypto";
import { identifyOperation, previousOperation, reusedOperation } from "./ticket-operation";
import { isAbsolute } from "node:path";
import { storeTicketAttachments } from "./store-ticket-attachments";
// DB操作に使用する関数。
import { and, eq, sql } from "drizzle-orm";

// ログイン中の社員情報の型。
import type { EmployeeIdentity } from "@team-task-board/contracts/auth";

// DB接続用の共通関数。
import { getDb } from "@team-task-board/db-client";

// 使用するテーブル定義。
import { teams, teamMemberships } from "../db/schema/teams";
import { tickets } from "../db/schema/tickets";
import { ticketEvents } from "../db/schema/ticket-creation";

// 所属確認と権限確認に使用する関数。
import { activeMembershipCondition } from "../teams/active-membership";
import { getTicketPermissions } from "../teams/get-ticket-permissions";
import type { TicketPermissions } from "@team-task-board/board-contracts/tickets";
import { ATTACHMENT_COUNT_ERROR, MAX_ATTACHMENTS } from "@team-task-board/board-contracts/attachments";

// バリデーションを通過した入力情報の型。
import type { TicketInput } from "./validate-ticket";

// チケットを新規登録する関数。
export async function createTicket(
  employee: EmployeeIdentity,
  teamId: string,
  input: TicketInput,
  initial: TicketPermissions,
  operationId: string = randomUUID(),
) {
  // DBに接続する。
  const db = getDb();
  const operation = await identifyOperation(operationId, { type: initial.mode, teamId, input });

  // 登録できない場合の結果を作成する共通関数。
  function fail(status: number, message: string) {
    return {
      ok: false,
      status,
      message,
    } as const;
  }

  // 1. トランザクションを開始する。
  // 採番・チケット・履歴・添付情報をまとめて確定する。
  return db.transaction(async (tx) => {

    // 対象チームを検索する条件。
    const teamFilter = and(
      eq(teams.id, teamId),
      eq(teams.companyId, employee.companyId),
    );

    // 2. チームの行をロックする。
    // 同時起票によるチケット番号の重複を防ぐ。
    const [team] = await tx
      .select({
        id: teams.id,
      })
      .from(teams)
      .where(teamFilter)
      .for("update");

    // チームが存在しない場合。
    if (!team) {
      return fail(404, "チームが見つかりません。");
    }

    // 3. 登録直前に所属と権限を再確認する。
    const current = await getTicketPermissions(
      employee,
      teamId,
      tx,
    );

    // チームに所属していない場合。
    if (!current) {
      return fail(404, "チームが見つかりません。");
    }

    // 起票権限がない場合。
    if (current.mode === "forbidden") {
      return fail(403, "起票する権限がありません。");
    }

    // 最初の権限確認から起票方法が変更された場合。
    if (current.mode !== initial.mode) {
      return fail(
        409,
        "起票方法が変わりました。画面を更新してください。",
      );
    }

    // 再送時は現在のチケットを再登録せず、初回の起票結果を返す。
    const previous = await previousOperation(tx, employee.employeeId, operationId);
    if (previous) {
      if (previous.operationHash !== operation.operationHash) return fail(409, reusedOperation);
      const direct = current.mode === "direct";
      return {
        ok: true,
        replayed: true,
        ticket: {
          id: previous.ticketId, ticketNo: previous.ticketNo,
          approvalStatus: direct ? "not_required" : "pending",
          workStatus: direct ? "todo" : null,
        },
      } as const;
    }

    // 4. 担当者が指定されている場合。
    if (input.assigneeEmployeeId) {

      // 担当者を割り振る権限を確認する。
      if (!current.canAssign) {
        return fail(403, "担当者を指定できません。");
      }

      // 指定された担当者が同じチームに所属しているか確認する。
      const [assignee] = await tx
        .select({
          id: teamMemberships.employeeId,
        })
        .from(teamMemberships)
        .where(
          and(
            eq(teamMemberships.teamId, teamId),
            activeMembershipCondition({
              companyId: employee.companyId,
              employeeId: input.assigneeEmployeeId,
            }),
          ),
        );

      // 担当者が存在しない・所属していない場合。
      if (!assignee) {
        return fail(400, "同じチームの担当者を選んでください。");
      }
    }

    // 5. 添付資料の件数を確認する。
    if (input.attachments.length > MAX_ATTACHMENTS) {
      return fail(400, ATTACHMENT_COUNT_ERROR);
    }

    // 添付ファイルの保存先を環境変数から取得する。
    const root = process.env.TICKET_ATTACHMENT_DIR ?? "";

    // 添付資料がある場合は保存先の設定を確認する。
    if (input.attachments.length > 0 && !isAbsolute(root)) {
      return fail(503, "添付資料の保存先が未設定です。");
    }

    // 6. チケット番号を採番する。
    // 現在の最終チケット番号に1を加算する。
    const [number] = await tx
      .update(teams)
      .set({
        lastTicketNo: sql`${teams.lastTicketNo} + 1`,
      })
      .where(teamFilter)
      .returning({
        ticketNo: teams.lastTicketNo,
      });

    // 直接起票かどうかを判定する。
    const direct = current.mode === "direct";

    // 7. チケットテーブルに新規登録する。
    const [ticket] = await tx
      .insert(tickets)
      .values({
        // 所属チームID。
        teamId,

        // 採番したチケット番号。
        ticketNo: number.ticketNo,

        // 起票者の社員ID。
        createdByEmployeeId: employee.employeeId,

        // 担当者の社員ID。
        assigneeEmployeeId: input.assigneeEmployeeId,

        // 入力されたタイトル・説明・期限。
        title: input.title,
        description: input.description,
        dueOn: input.dueOn,

        // 直接起票なら承認不要、申請なら承認待ち。
        approvalStatus: direct ? "not_required" : "pending",

        // 直接起票なら未着手、申請なら作業フェーズなし。
        workStatus: direct ? "todo" : null,
      })

      // 登録したチケットの情報を取得する。
      .returning({
        id: tickets.id,
        ticketNo: tickets.ticketNo,
        approvalStatus: tickets.approvalStatus,
        workStatus: tickets.workStatus,
      });

    // 8. チケットの操作履歴を登録する。
    await tx.insert(ticketEvents).values({
      ticketId: ticket.id,
      actorEmployeeId: employee.employeeId,
      ...operation,
      eventType: direct ? "created" : "requested",
      afterValues: ticket,
    });

    // 9. 添付資料を保存する。
    await storeTicketAttachments(tx, root, ticket.id, employee.employeeId, input.attachments);

    // 10. 登録成功の結果を返す。
    // トランザクションが確定するとroute.tsに結果が渡る。
    return {
      ok: true,
      replayed: false,
      ticket,
    } as const;
  });
}
