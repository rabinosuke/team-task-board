import { randomUUID } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { expect, vi } from "vitest";
import { EMPLOYEE_SESSION_COOKIE_NAME } from "@team-task-board/contracts/auth";
import { readInvitationDirectory, type InvitationEmployee } from "@team-task-board/contracts/invitations";
import { getDb } from "@team-task-board/db-client";
import { employees } from "@/db/schema/accounts";
import { adminEvents } from "@/db/schema/admin-events";
import { employeeAuthTokens as tokens } from "@/db/schema/employee-auth-tokens";
import { authenticateEmployee } from "@/platform/auth/authenticate-employee";
import { createEmployeeSession } from "@/platform/auth/create-employee-session";
import * as sessionLookup from "@/platform/auth/find-active-employee-session";
import { createSessionToken, hashSessionToken } from "@/platform/auth/session-token";
import * as mail from "@/platform/employees/invitation-mail";
import { POST as activate } from "../../auth/activate/route";
import { dbTest, withDirectory, type Fixture } from "../directory-test";
import { GET, POST } from "./route";

const endpoint = "http://platform/api/employees/invitations";
const password = randomUUID();
const cookie = (session: string) => EMPLOYEE_SESSION_COOKIE_NAME + "=" + session;
function list(session: string) {
  return GET(new NextRequest(endpoint, { headers: { Cookie: cookie(session) } }));
}
function setPassword(token: string, confirmation: string = password, site = "same-origin") {
  return activate(new Request("http://platform/api/auth/activate", {
    method: "POST", headers: { "Content-Type": "application/json", "Sec-Fetch-Site": site },
    body: JSON.stringify({ token, password, confirmation }),
  }));
}

async function withInvitation(run: (ctx: Awaited<ReturnType<typeof prepare>>) => Promise<void>, expired = false) {
  try {
    await withDirectory(async fixture => run(await prepare(fixture, expired)));
  } finally {
    vi.restoreAllMocks();
  }
}

async function prepare(fixture: Fixture, expired: boolean) {
  const { admin, company, db, token } = fixture;
  const employeeId = randomUUID(), email = employeeId + "@example.test";
  const invitedAt = expired ? new Date(Date.now() - 172800000) : null;
  await db.insert(employees).values({ id: employeeId, companyId: company, employeeCode: "003", fullName: "招待", email, invitedAt });
  const sendMail = vi.spyOn(mail, "sendInvitationMail").mockResolvedValue(undefined);
  const target: InvitationEmployee = { employeeId, email, employeeCode: "003", name: "招待",
    invitedAt: invitedAt?.toISOString() ?? null, status: expired ? "invited" : "uninvited", expired };
  const send = (row = target, session = token, viewer = admin, site = "same-origin") => POST(new NextRequest(endpoint, {
    method: "POST", headers: { Cookie: cookie(session), "Content-Type": "application/json", "Sec-Fetch-Site": site },
    body: JSON.stringify({ expectedViewerEmployeeId: viewer, target: row }),
  }));
  async function directory() {
    const response = await list(token);
    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    const data = readInvitationDirectory(await response.json());
    expect(data.viewerEmployeeId).toBe(admin);
    expect(data.employees.map(row => row.employeeCode)).toEqual(["001", "002", "003"]);
    return data.employees[2];
  }
  const links = () => db.select().from(tokens).where(eq(tokens.employeeId, employeeId));
  const history = () => db.select().from(adminEvents).where(eq(adminEvents.targetEmployeeId, employeeId));
  return { ...fixture, target, directory, send, sendMail, links, history };
}

type Transaction = Parameters<Parameters<ReturnType<typeof getDb>["transaction"]>[0]>[0];

async function waitForSecondTransaction(tx: Transaction) {
  await vi.waitFor(async () => {
    const { rows } = await tx.execute<{ waiting: boolean }>(sql`
      select exists (select 1 from pg_locks where not granted and locktype = 'transactionid'
        and pg_backend_pid() = any(pg_blocking_pids(pid))) as waiting`);
    expect(rows[0].waiting).toBe(true);
  }, { timeout: 2500, interval: 15 });
}

dbTest("会社・管理者・本人・宛先・状態が一致した場合だけ送信する", () =>
  withInvitation(async ({ member, other, db, send, sendMail, target, history, links, token, directory }) => {
    const session = (await createEmployeeSession(member)).token;
    for (const [value, status] of [["", 401], [session, 403]] as const) {
      expect((await list(value)).status).toBe(status);
      expect((await send(target, value)).status).toBe(status);
    }
    expect(await directory()).toEqual(target);
    expect((await send(target, token, member)).status).toBe(403);
    expect((await send(target, token, undefined, "cross-site")).status).toBe(403);
    const id = randomUUID();
    await db.insert(employees).values({ id, companyId: other, employeeCode: "003", fullName: "招待", email: target.email });
    expect((await send({ ...target, employeeId: id })).status).toBe(404);
    expect((await send({ ...target, employeeId: member })).status).toBe(409);
    expect((await send({ ...target, email: "old@example.test" })).status).toBe(409);
    expect((await send({ ...target, status: "active" })).status).toBe(400);
    expect(sendMail).not.toHaveBeenCalled();
    expect(await links()).toHaveLength(0);
    expect(await history()).toHaveLength(0);
  }));

dbTest("招待一覧は本人確認後に別接続で確定した送信を次回の取得で反映する", () =>
  withInvitation(async ({ directory, send, target }) => {
    const read = sessionLookup.findActiveEmployeeSession;
    const lookup = vi.spyOn(sessionLookup, "findActiveEmployeeSession").mockImplementationOnce(async (...args) => {
      const viewer = await read(...args);
      expect((await send()).status).toBe(204);
      return viewer;
    });
    expect(await directory()).toEqual(target);
    expect(lookup).toHaveBeenCalled();
    expect(await directory()).toMatchObject({ status: "invited", expired: false });
  }));

dbTest("入口の管理者情報が古ければDBの資格で拒否し、履歴もメールも残さない", () =>
  withInvitation(async ({ member, company, target, send, sendMail, links, history }) => {
    const { token } = await createEmployeeSession(member);
    vi.spyOn(sessionLookup, "findActiveEmployeeSession").mockResolvedValueOnce({
      employeeId: member, companyId: company, isCompanyAdmin: true,
    });
    expect((await send(target, token, member)).status).toBe(403);
    expect(await history()).toHaveLength(0);
    expect(await links()).toHaveLength(0);
    expect(sendMail).not.toHaveBeenCalled();
  }));

for (const expired of [false, true]) {
  dbTest((expired ? "再発行" : "初回発行") + "の履歴が外部キー制約で失敗したら発行を取り消して送信前に止まる", () =>
    withInvitation(async ({ db, admin, send, target, directory, sendMail, history, links }) => {
      if (expired) {
        await db.insert(tokens).values({ employeeId: target.employeeId, purpose: "invite",
          tokenHash: hashSessionToken(createSessionToken()), createdAt: new Date(Date.now() - 172800000),
          expiresAt: new Date(Date.now() - 86400000) });
      }
      const previous = await links();
      const actor = vi.spyOn(adminEvents.actorEmployeeId, "mapToDriverValue").mockReturnValueOnce(randomUUID());
      vi.spyOn(console, "error").mockImplementation(() => {});
      expect((await send()).status).toBe(503);
      expect(actor).toHaveBeenCalledWith(admin);
      expect(await links()).toEqual(previous);
      expect(await directory()).toEqual(target);
      expect(await history()).toHaveLength(0);
      expect(sendMail).not.toHaveBeenCalled();
      actor.mockRestore();
      expect((await send()).status).toBe(204);
    }, expired));
}

dbTest("初回発行は1回のみ。使用後の再利用はできず、設定したパスワードでログインできる", () =>
  withInvitation(async ({ send, sendMail, target, history, links, directory, company, admin }) => {
    const result = await send();
    expect(result.status).toBe(204);
    expect(result.headers.get("Cache-Control")).toBe("no-store");
    expect(result.headers.get("Invitation-Sent-At")).toBe((await directory()).invitedAt);
    const [[recipient, secret]] = sendMail.mock.calls;
    expect(recipient).toEqual({ email: target.email, companyCode: company, employeeCode: "003" });
    const [link] = await links();
    expect(link.tokenHash).toBe(hashSessionToken(secret));
    expect(link.expiresAt.getTime() - link.createdAt.getTime()).toBe(86400000);
    expect(await directory()).toMatchObject({ status: "invited", expired: false });
    expect((await send()).status).toBe(409);
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(await history()).toMatchObject([{ actorEmployeeId: admin, eventType: "employee_invited",
      beforeValues: null, afterValues: { invitationStatus: "invited" } }]);
    const login = () => authenticateEmployee(company, "003", password);
    expect(await login()).toBeNull();
    expect((await setPassword(secret, "違う")).status).toBe(400);
    expect((await setPassword(secret, password, "cross-site")).status).toBe(403);
    expect((await setPassword(secret)).status).toBe(204);
    expect((await setPassword(secret)).status).toBe(410);
    expect((await links())[0].usedAt).toBeInstanceOf(Date);
    expect(await directory()).toMatchObject({ status: "active", expired: false });
    expect(await login()).toBe(target.employeeId);
    expect((await send()).status).toBe(409);
  }));

for (const passwordHash of [null, ""]) {
  dbTest("利用開始日時があってもハッシュが" + (passwordHash === null ? "NULL" : "空文字") + "なら招待と初回設定ができる", () =>
    withInvitation(async ({ target, directory, company, send, sendMail }) => {
      await getDb().update(employees).set({ activatedAt: new Date(), passwordHash }).where(eq(employees.id, target.employeeId));
      expect(await authenticateEmployee(company, "003", password)).toBeNull();
      expect(await directory()).toEqual(target);
      expect((await send()).status).toBe(204);
      expect(await directory()).toMatchObject({ status: "invited", expired: false });
      expect((await setPassword(sendMail.mock.calls[0][1])).status).toBe(204);
      expect(await directory()).toMatchObject({ status: "active", expired: false });
      expect(await authenticateEmployee(company, "003", password)).toBe(target.employeeId);
      expect((await send()).status).toBe(409);
    }));
}

dbTest("期限切れの再発行は旧リンクを失効させる。用途の異なるリンクには触れない", () =>
  withInvitation(async ({ target, directory, db, send, links, sendMail, history }) => {
    const old = createSessionToken(), reset = createSessionToken();
    await db.insert(tokens).values([
      { employeeId: target.employeeId, purpose: "invite", tokenHash: hashSessionToken(old),
        createdAt: new Date(Date.now() - 172800000), expiresAt: new Date(Date.now() - 86400000) },
      { employeeId: target.employeeId, purpose: "password_reset", tokenHash: hashSessionToken(reset),
        expiresAt: new Date(Date.now() + 86400000) },
    ]);
    expect(await directory()).toEqual(target);
    expect((await setPassword(old)).status).toBe(410);
    expect((await setPassword(reset)).status).toBe(410);
    expect((await send({ ...target, invitedAt: new Date(0).toISOString() })).status).toBe(409);
    const response = await send();
    expect(response.status).toBe(204);
    expect(response.headers.get("Invitation-Sent-At")).toBe((await directory()).invitedAt);
    expect((await send()).status).toBe(409);
    const saved = await links();
    expect(saved.find(row => row.tokenHash === hashSessionToken(old))?.revokedAt).toBeInstanceOf(Date);
    expect(saved.find(row => row.purpose === "password_reset")).toMatchObject({ revokedAt: null, usedAt: null });
    expect(await history()).toMatchObject([{ eventType: "employee_reinvited" }]);
    expect((await setPassword(sendMail.mock.calls[0][1])).status).toBe(204);
  }, true));

for (const rollback of [false, true]) {
  dbTest("初回設定の同時実行で先行の" + (rollback ? "取消後だけ後続が設定できる" : "設定後は後続が利用できない"), () =>
    withInvitation(async ({ send, sendMail, links, company, target }) => {
      expect((await send()).status).toBe(204);
      const secret = sendMail.mock.calls[0][1];
      const database = getDb(), transact = database.transaction.bind(database);
      let second: ReturnType<typeof setPassword> | undefined;
      let waited = false;
      if (rollback) vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(database, "transaction").mockImplementationOnce((work, options) =>
        transact(async tx => {
          const saved = await work(tx);
          second = setPassword(secret);
          await waitForSecondTransaction(tx);
          expect((await links())[0].usedAt).toBeNull();
          expect(await authenticateEmployee(company, "003", password)).toBeNull();
          waited = true;
          if (rollback) throw new Error("確定前にテストで取り消す");
          return saved;
        }, options));
      const first = await setPassword(secret);
      const next = await second;
      expect(waited).toBe(true);
      expect([first.status, next?.status]).toEqual(rollback ? [503, 204] : [204, 410]);
      expect((await links())[0].usedAt).toBeInstanceOf(Date);
      expect(await authenticateEmployee(company, "003", password)).toBe(target.employeeId);
    }));

  dbTest("同時送信で先行の" + (rollback ? "SMTP失敗後は後続だけ確定" : "成功後は後続の送信なし"), () =>
    withInvitation(async ({ send, sendMail, history, links, directory }) => {
      const database = getDb(), transact = database.transaction.bind(database);
      let second: ReturnType<typeof send> | undefined;
      let waited = false;
      if (rollback) vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(database, "transaction").mockImplementationOnce((work, options) =>
        transact(async tx => {
          sendMail.mockImplementationOnce(async () => {
            second = send();
            await waitForSecondTransaction(tx);
            expect(await links()).toHaveLength(0);
            expect(await history()).toHaveLength(0);
            waited = true;
            if (rollback) throw new Error("SMTPで拒否");
          });
          return work(tx);
        }, options));
      const first = await send();
      const next = await second;
      expect(waited).toBe(true);
      expect([first.status, next?.status]).toEqual(rollback ? [503, 204] : [204, 409]);
      expect(sendMail).toHaveBeenCalledTimes(rollback ? 2 : 1);
      expect(await history()).toHaveLength(1);
      expect(await links()).toHaveLength(1);
      expect(await directory()).toMatchObject({ status: "invited", expired: false });
      if (rollback) expect((await setPassword(sendMail.mock.calls[0][1])).status).toBe(410);
    }));
}
