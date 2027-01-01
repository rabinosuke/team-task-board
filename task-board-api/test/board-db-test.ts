import { adminEvents } from "../../platform-api/db/schema/admin-events";
import { randomUUID } from "node:crypto";
import { eq, inArray } from "drizzle-orm";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, vi } from "vitest";
import { closeDb } from "@team-task-board/db-client";
import { openTestSetupDb } from "@team-task-board/db-client/testing";
import { companies, employees, operators } from "../../platform-api/db/schema/accounts";
import { teams, teamMemberships, teamCreationGrants, teamCreationOps } from "../db/schema/teams";
import { boardPreferences } from "../db/schema/board-preferences";
import { tickets } from "../db/schema/tickets";
import {
  ticketAttachments,
  ticketEvents,
  teamMemberPermissions,
} from "../db/schema/ticket-creation";

// Vitestのテストごとに、データを準備・削除する専用の接続を開く。
// 検索する関数は本番コードと同じgetDb()で、読み取り用の別接続を使う。
const boardTest = test
  .extend("setupDb", async ({}, { onCleanup }) => {
    const setupDb = await openTestSetupDb("task_board_api");
    onCleanup(async () => {
      await Promise.all([setupDb.$client.end(), closeDb()]);
    });
    return setupDb;
  })
  // folder を要求したテストだけに専用の一時保存先を渡す。
  .extend("folder", async ({}, { onCleanup }) => {
    const folder = await mkdtemp(join(tmpdir(), "ttb-attachments-"));
    vi.stubEnv("TICKET_ATTACHMENT_DIR", folder);
    onCleanup(async () => {
      vi.unstubAllEnvs();
      await rm(folder, { recursive: true, force: true });
    });
    return folder;
  })
  .extend("board", async ({ setupDb }, { onCleanup }) => {
    // 同時に走るテストと混ざらないように、会社と社員を毎回作り直す。
    const operatorId = randomUUID();
    const companyId = randomUUID();
    const employeeA = { id: randomUUID(), companyId, employeeCode: "A001", fullName: "テスト社員A" };
    const employeeB = { id: randomUUID(), companyId, employeeCode: "B001", fullName: "テスト社員B" };
    const developmentTeam = { id: randomUUID(), companyId, name: "開発チーム" };
    const salesTeam = { id: randomUUID(), companyId, name: "営業チーム" };

    // 共通データを一括登録する。途中で失敗したらトランザクション全体を取り消す。
    await setupDb.transaction(async (tx) => {
      await tx.insert(operators).values({
        id: operatorId,
        email: `operator-${operatorId}@example.com`,
        passwordHash: "unused-in-this-test",
      });
      await tx.insert(companies).values({
        id: companyId,
        companyCode: companyId,
        name: "ボード結合テスト用の会社",
        createdByOperatorId: operatorId,
      });
      const activated = { activatedAt: new Date(), passwordHash: "unused-in-this-test" };
      await tx.insert(employees).values([
        { ...employeeA, ...activated, email: `${employeeA.id}@example.com` },
        { ...employeeB, ...activated, email: `${employeeB.id}@example.com` },
      ]);
      await tx.insert(teams).values([developmentTeam, salesTeam]);
      // 両テストで共通する所属。ほかの所属やチケットは各テストで追加する。
      await tx.insert(teamMemberships).values({
        companyId,
        teamId: developmentTeam.id,
        employeeId: employeeA.id,
        role: "leader",
      });
    });

    // テストが失敗しても、接続を閉じる前にこの会社のデータだけを子から順に削除する。
    onCleanup(async () => {
      await setupDb.transaction(async (tx) => {
        // 各テストで追加したチームも含めて、今回の会社のチームIDを絞り込む。
        const teamIds = tx.select({ id: teams.id }).from(teams).where(eq(teams.companyId, companyId));
        // このテストで作ったチームのチケットだけを対象にする。
        const ticketIds = tx
          .select({ id: tickets.id })
          .from(tickets)
          .where(inArray(tickets.teamId, teamIds));

        // チケットを参照する添付情報と履歴を先に削除する。
        await tx.delete(ticketAttachments).where(inArray(ticketAttachments.ticketId, ticketIds));
        await tx.delete(ticketEvents).where(inArray(ticketEvents.ticketId, ticketIds));
        await tx.delete(tickets).where(inArray(tickets.teamId, teamIds));

        await tx.delete(adminEvents).where(eq(adminEvents.companyId, companyId));
        // 所属を削除する前に個別権限を削除する。
        await tx.delete(teamMemberPermissions).where(inArray(teamMemberPermissions.teamId, teamIds));
        await tx.delete(boardPreferences).where(inArray(boardPreferences.teamId, teamIds));
        await tx.delete(teamMemberships).where(eq(teamMemberships.companyId, companyId));
        await tx.delete(teamCreationOps).where(eq(teamCreationOps.companyId, companyId));
        await tx.delete(teams).where(eq(teams.companyId, companyId));
        await tx.delete(teamCreationGrants).where(eq(teamCreationGrants.companyId, companyId));
        await tx.delete(employees).where(eq(employees.companyId, companyId));
        await tx.delete(companies).where(eq(companies.id, companyId));
        await tx.delete(operators).where(eq(operators.id, operatorId));
      });
    });

    return { companyId, employeeA, employeeB, developmentTeam, salesTeam };
  });

// 通常の単体テストでは実行しない。接続先もopenTestSetupDbで再確認する。
export const dbTest = boardTest.skipIf(process.env.RUN_DB_TESTS !== "1");
