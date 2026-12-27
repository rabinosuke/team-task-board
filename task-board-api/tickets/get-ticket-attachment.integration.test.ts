import { randomUUID } from "node:crypto";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, vi } from "vitest";
import { teamMemberships } from "../db/schema/teams";
import { ticketAttachments } from "../db/schema/ticket-creation";
import { tickets } from "../db/schema/tickets";
import { dbTest } from "../test/board-db-test";
import { getTicketAttachment } from "./get-ticket-attachment";
import { getTicketDetail } from "./get-ticket-detail";

dbTest("添付は日時順で返す。担当者と添付者を区別し、全件削除しても詳細を開ける", async ({ setupDb, board }) => {
  const { companyId, employeeA, employeeB, developmentTeam } = board;
  const teamId = developmentTeam.id;
  const viewer = { companyId, employeeId: employeeA.id };
  const ticketId = randomUUID();
  await setupDb.insert(teamMemberships).values({ companyId, teamId, employeeId: employeeB.id, role: "member" });
  await setupDb.insert(tickets).values({
    id: ticketId, teamId, ticketNo: 1, title: "添付あり", workStatus: "todo",
    approvalStatus: "approved", createdByEmployeeId: employeeA.id, assigneeEmployeeId: employeeB.id,
    archivedAt: new Date(),
  });
  const common = { ticketId, uploadedByEmployeeId: employeeA.id, mediaType: "text/plain", sizeBytes: 3 };
  const first = { id: randomUUID(), fileName: "メモ.txt", uploadedAt: new Date("2026-01-01T00:00:00Z") };
  const last = { id: randomUUID(), fileName: "補足.txt", uploadedAt: new Date("2026-01-02T00:00:00Z") };
  await setupDb.insert(ticketAttachments).values([
    { ...common, ...last, storageKey: randomUUID() },
    { ...common, ...first, storageKey: randomUUID() },
    { ...common, fileName: "削除済.txt", storageKey: randomUUID(), deletedAt: new Date() },
  ]);
  const detail = await getTicketDetail(viewer, teamId, ticketId);
  expect(detail?.assigneeName).toBe(employeeB.fullName);
  expect(detail?.attachments).toEqual([first, last].map((file) => ({
    id: file.id, fileName: file.fileName, sizeBytes: 3, uploaderName: employeeA.fullName,
    uploadedAt: file.uploadedAt.toISOString(), canDelete: false,
  })));

  const deletedOnly = randomUUID();
  await setupDb.insert(tickets).values({
    id: deletedOnly, teamId, ticketNo: 2, title: "全件削除", workStatus: "todo",
    approvalStatus: "approved", createdByEmployeeId: employeeA.id,
  });
  await setupDb.insert(ticketAttachments).values({
    ...common, ticketId: deletedOnly, fileName: "削除済.txt", storageKey: randomUUID(), deletedAt: new Date(),
  });
  expect((await getTicketDetail(viewer, teamId, deletedOnly))?.attachments).toEqual([]);
});

dbTest("本人の所属・チーム・チケット・添付・公開状態と削除日時を取得のたびに照合する", async ({ setupDb, board }) => {
  const { companyId, employeeA, employeeB, developmentTeam, salesTeam } = board;
  const teamId = developmentTeam.id;
  const viewer = { companyId, employeeId: employeeA.id };
  const ticketId = randomUUID();
  const anotherId = randomUUID();
  const pendingId = randomUUID();
  const deletedId = randomUUID();
  const invalidKeyId = randomUUID();
  const pendingFileId = randomUUID();
  const id = randomUUID();
  const storageKey = randomUUID();
  const fileName = "動作確認.txt";
  const bytes = Buffer.from("確認");
  const folder = await mkdtemp(join(tmpdir(), "attachment-test-"));
  vi.stubEnv("TICKET_ATTACHMENT_DIR", folder);
  try {
    await writeFile(join(folder, storageKey), bytes);
    const common = { teamId, createdByEmployeeId: employeeA.id, title: "確認" };
    await setupDb.insert(teamMemberships).values({ ...viewer, teamId: salesTeam.id, role: "member" });
    await setupDb.insert(tickets).values([
      { ...common, id: ticketId, ticketNo: 1, approvalStatus: "not_required", workStatus: "todo" },
      { ...common, id: anotherId, ticketNo: 2, approvalStatus: "approved", workStatus: "todo" },
      { ...common, id: pendingId, ticketNo: 3, approvalStatus: "pending", workStatus: null },
    ]);
    const file = { ticketId, uploadedByEmployeeId: employeeA.id, fileName, sizeBytes: bytes.length, mediaType: "text/plain" };
    await setupDb.insert(ticketAttachments).values([
      { ...file, id, storageKey },
      { ...file, id: deletedId, storageKey: randomUUID(), deletedAt: new Date() },
      { ...file, id: invalidKeyId, storageKey: "../" + randomUUID() },
      { ...file, id: pendingFileId, ticketId: pendingId, storageKey: randomUUID() },
    ]);

    const download = () => getTicketAttachment(viewer, teamId, ticketId, id);
    expect(await download()).toEqual({ fileName, bytes });
    expect(await getTicketAttachment(viewer, salesTeam.id, ticketId, id)).toBeNull();
    expect(await getTicketAttachment(viewer, teamId, anotherId, id)).toBeNull();
    expect(await getTicketAttachment(viewer, teamId, ticketId, "invalid")).toBeNull();
    expect(await getTicketAttachment({ companyId, employeeId: employeeB.id }, teamId, ticketId, id)).toBeNull();
    expect(await getTicketAttachment({ ...viewer, companyId: randomUUID() }, teamId, ticketId, id)).toBeNull();

    expect(await getTicketAttachment(viewer, teamId, ticketId, deletedId)).toBeNull();
    expect(await getTicketAttachment(viewer, teamId, pendingId, pendingFileId)).toBeNull();
    await expect(getTicketAttachment(viewer, teamId, ticketId, invalidKeyId)).rejects.toThrow("保存先");
  } finally {
    vi.unstubAllEnvs();
    await rm(folder, { recursive: true, force: true });
  }
});
