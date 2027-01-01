import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { after } from "next/server";
import { afterEach, expect, vi } from "vitest";
import { getDb } from "@team-task-board/db-client";
import { employees } from "@/db/schema/accounts";
import { employeeAuthTokens as tokens } from "@/db/schema/employee-auth-tokens";
import { hashPassword } from "@/lib/auth/password";
import { createEmployeeSession, createLoginSession } from "@/platform/auth/create-employee-session";
import { findActiveEmployeeSession } from "@/platform/auth/find-active-employee-session";
import * as mail from "@/platform/auth/password-mail";
import { requestPasswordReset } from "@/platform/auth/request-password-reset";
import { createSessionToken, hashSessionToken } from "@/platform/auth/session-token";
import { dbTest, withDirectory, type Fixture } from "../employees/directory-test";
import { waitForSecondTransaction } from "../employees/wait-for-second-transaction";
import { POST as activate } from "./activate/route";
import { POST as forgot } from "./forgot-password/route";
import { POST as reset } from "./reset-password/route";

vi.mock("next/server", async load => ({ ...await load<typeof import("next/server")>(), after: vi.fn() }));
afterEach(() => { vi.restoreAllMocks(); vi.resetAllMocks(); });

const password: string = randomUUID();
function post(body: unknown, site = "same-origin", type = "application/json") {
  return new Request("http://platform/api/auth/", {
    method: "POST", headers: { "Content-Type": type, "Sec-Fetch-Site": site, "Idempotency-Key": randomUUID() }, body: JSON.stringify(body),
  });
}
const change = (token: string, value = password) => ({ token, password: value, confirmation: value });
const save = (token: string, value = password) => reset(post(change(token, value)));

function prepare({ company, db, member }: Fixture) {
  const codes = { companyId: company, employeeId: "002" };
  const send = vi.spyOn(mail, "sendPasswordResetMail").mockResolvedValue(undefined);
  const issue = (operationId: string = randomUUID()) => requestPasswordReset(codes, operationId);
  const links = () => db.select().from(tokens).where(eq(tokens.employeeId, member));
  const employee = async () => (await db.select().from(employees).where(eq(employees.id, member)))[0];
  const addLink = async (purpose: "invite" | "password_reset", expired = false) => {
    const secret = createSessionToken();
    await db.insert(tokens).values({ employeeId: member, purpose, tokenHash: hashSessionToken(secret),
      createdAt: new Date(Date.now() - 3600000), expiresAt: new Date(Date.now() + (expired ? -1 : 600000)) });
    return secret;
  };
  return { codes, send, issue, links, employee, addLink };
}

dbTest("申込みではアカウントの有無・利用開始・SMTPにかかわらず、応答後にだけ登録先への送信を試みる", () =>
  withDirectory(async fixture => {
    const { db, member, company, other } = fixture;
    const { codes, send, links } = prepare(fixture);
    const jobs: (() => unknown)[] = [];
    vi.mocked(after).mockImplementation(job => { if (typeof job === "function") jobs.push(job); });
    for (const request of [post({ ...codes, email: "else@example.test" }), post({ ...codes, employeeId: "0\n02" }),
      post({}, "same-origin", "text/plain"), post(null)]) {
      expect((await forgot(request)).status).toBe(400);
    }
    expect((await forgot(post(codes, "cross-site"))).status).toBe(403);
    const missing = post(codes);
    missing.headers.delete("Idempotency-Key");
    expect((await forgot(missing)).status).toBe(400);
    missing.headers.set("Idempotency-Key", "invalid");
    expect((await forgot(missing)).status).toBe(400);
    expect(jobs).toHaveLength(0);
    await db.insert(employees).values([
      { employeeCode: "003", activatedAt: null, passwordHash: "unused" },
      { employeeCode: "004", activatedAt: new Date(), passwordHash: null },
      { employeeCode: "005", activatedAt: new Date(), passwordHash: "" },
      { employeeCode: "006", activatedAt: new Date(), passwordHash: "unused", email: "invalid" },
    ].map(row => ({ companyId: company, fullName: "テスト", email: "a@example.test", ...row })));
    const submit = async (employeeId: string, companyId = company) => {
      const response = await forgot(post({ employeeId, companyId }));
      expect(response.status).toBe(202);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      expect(response.headers.has("Set-Cookie")).toBe(false);
      expect(await response.text()).toBe("");
    };
    for (const code of ["000", " 002", "003", "004", "005", "006"]) await submit(code);
    await submit("001", other);
    await submit("002");
    await submit("002");
    await submit("002");
    expect(jobs).toHaveLength(10);
    expect(send).not.toHaveBeenCalled();
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    send.mockRejectedValueOnce(new Error("private"));
    for (const job of jobs) await job();
    expect(send).toHaveBeenCalledTimes(2);
    for (const [email] of send.mock.calls) expect(email).toBe(member + "@example.test");
    expect(log.mock.calls).toEqual([["パスワード再設定メールの処理に失敗しました。"]]);
    const saved = await links();
    expect(saved).toHaveLength(1);
    expect(saved[0].tokenHash).toBe(hashSessionToken(send.mock.calls[1][1]));
    expect(saved[0].expiresAt.getTime() - saved[0].createdAt.getTime()).toBe(1800000);
  }));

dbTest("会社と社員IDはログインと同じ完全一致・NFC一意を優先し、曖昧な宛先に送らない", () =>
  withDirectory(async fixture => {
    const { send } = prepare(fixture);
    const { db, member, company, other } = fixture;
    const submit = (employeeId: string, companyId = company) => requestPasswordReset({ employeeId, companyId }, randomUUID());
    await submit("Å");
    await submit("Å", other);
    await db.insert(employees).values({ companyId: company, employeeCode: "Å", fullName: "別社員",
      email: "exact@example.test", passwordHash: "unused", activatedAt: new Date() });
    await submit("\u212b");
    await submit("Å");
    expect(send.mock.calls.map(([to]) => to)).toEqual([member + "@example.test", expect.any(String), "exact@example.test"]);
    expect(send.mock.calls[1][0]).not.toBe(member + "@example.test");
  }, "A\u030a"));

dbTest("同じ送信先でも社員ごとに別の操作とリンクを記録する", () =>
  withDirectory(async fixture => {
    const { db, company, member } = fixture;
    const { codes, send } = prepare(fixture);
    const shared = member + "@example.test", another = randomUUID();
    await db.insert(employees).values({ id: another, companyId: company, employeeCode: "003", fullName: "同じ宛先",
      email: shared, passwordHash: "unused", activatedAt: new Date() });
    const first = randomUUID(), second = randomUUID();
    expect(await requestPasswordReset(codes, first)).toBe("sent");
    expect(await requestPasswordReset({ ...codes, employeeId: "003" }, second)).toBe("sent");
    expect(send.mock.calls.map(([email, , id]) => [email, id])).toEqual([[shared, first], [shared, second]]);
    for (const [index, employeeId] of [member, another].entries()) {
      const rows = await db.select().from(tokens).where(eq(tokens.employeeId, employeeId));
      expect(rows).toMatchObject([{ tokenHash: hashSessionToken(send.mock.calls[index][1]), revokedAt: null }]);
    }
  }));

dbTest("再発行の失敗で旧リンクを保ち、成功時は以前の再設定だけ失効させる", () =>
  withDirectory(async fixture => {
    const { send, issue, links, addLink } = prepare(fixture);
    const old = await addLink("password_reset"), invite = await addLink("invite");
    send.mockRejectedValueOnce(new Error("SMTP"));
    const operation = randomUUID();
    await expect(issue(operation)).rejects.toThrow("SMTP");
    expect(await links()).toMatchObject([{ revokedAt: null }, { revokedAt: null }]);
    expect(await issue(operation)).toBe("sent");
    await issue();
    expect(send).toHaveBeenCalledTimes(2);
    const saved = await links();
    expect(saved).toHaveLength(3);
    expect(saved.find(row => row.purpose === "invite")).toMatchObject({ revokedAt: null, usedAt: null });
    const token = send.mock.calls[1][1];
    for (const invalid of [invite, old, send.mock.calls[0][1]]) expect((await save(invalid)).status).toBe(410);
    expect((await activate(post(change(token)))).status).toBe(410);
    expect((await save(token)).status).toBe(204);
  }));

dbTest("パスワードの更新は一度限りで、本人の全端末だけを失効し、招待・利用開始日時や権限を維持する", () =>
  withDirectory(async fixture => {
    const { company, member, token: otherSession } = fixture;
    const { issue, send, employee, links } = prepare(fixture);
    const old = randomUUID();
    await getDb().update(employees).set({ passwordHash: await hashPassword(old), invitedAt: new Date() })
      .where(eq(employees.id, member));
    const before = await employee();
    const login = (value: string) => createLoginSession(company, "002", value);
    const first = await createEmployeeSession(member);
    await issue();
    const second = await login(old);
    expect(second).not.toBeNull();
    const secret = send.mock.calls[0][1];
    const body = change(secret);
    for (const invalid of [change("wrong"), change(secret, "short"), { ...body, purpose: "invite" },
      { ...body, confirmation: old }, { ...body, employeeId: member }]) {
      expect((await reset(post(invalid))).status).toBe(400);
    }
    expect((await reset(post(body, "same-site"))).status).toBe(403);
    expect((await links())[0].usedAt).toBeNull();
    expect(await findActiveEmployeeSession(first.token)).not.toBeNull();
    const response = await save(secret);
    expect(response.status).toBe(204);
    expect(response.headers.has("Set-Cookie")).toBe(false);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect((await save(secret, old)).status).toBe(410);
    expect((await links())[0].usedAt).toBeInstanceOf(Date);
    for (const session of [first, second]) expect(await findActiveEmployeeSession(session?.token)).toBeNull();
    expect(await findActiveEmployeeSession(otherSession)).not.toBeNull();
    expect(await employee()).toEqual({ ...before, passwordHash: expect.any(String) });
    expect(await login(old)).toBeNull();
    expect(await login(password)).not.toBeNull();
  }));

dbTest("期限切れと利用開始条件を失った社員は再設定できない", () =>
  withDirectory(async fixture => {
    const { addLink, issue, send, links } = prepare(fixture);
    expect((await save(await addLink("password_reset", true))).status).toBe(410);
    await issue();
    await getDb().update(employees).set({ activatedAt: null }).where(eq(employees.id, fixture.member));
    expect((await save(send.mock.calls[0][1])).status).toBe(410);
    expect((await links()).every(row => row.usedAt === null)).toBe(true);
  }));

for (const rollback of [false, true]) {
  const outcome = rollback ? "先行取消し" : "先行確定";
  for (const same of [true, false]) dbTest((same ? "同じ" : "別の") + "操作IDで同時申込みの" + outcome + "でメールとリンクは1件だけ確定する", () =>
    withDirectory(async fixture => {
      const { issue, send, links } = prepare(fixture);
      const database = getDb(), transact = database.transaction.bind(database);
      const id = randomUUID();
      let second: ReturnType<typeof issue> | undefined;
      // 照合用の読み取り専用トランザクションを通し、発行の確定直前で止める。
      vi.spyOn(database, "transaction").mockImplementationOnce(transact).mockImplementationOnce((work, options) =>
        transact(async tx => {
          const result = await work(tx);
          second = issue(same ? id : randomUUID());
          await waitForSecondTransaction(tx);
          expect(await links()).toHaveLength(0);
          if (rollback) throw new Error("発行取消し");
          return result;
        }, options));
      if (rollback) await expect(issue(id)).rejects.toThrow("発行取消し");
      else expect(await issue(id)).toBe("sent");
      expect(await second).toBe(rollback ? "sent" : same ? "replayed" : "suppressed");
      expect(send).toHaveBeenCalledTimes(rollback ? 2 : 1);
      expect(await links()).toMatchObject([{ tokenHash: hashSessionToken(send.mock.calls[rollback ? 1 : 0][1]) }]);
    }));

  dbTest("同じリンクの同時設定で" + outcome + "後のパスワードと使用日時を照合する", () =>
    withDirectory(async fixture => {
      const { member, company } = fixture;
      const { addLink, links } = prepare(fixture);
      const token = await addLink("password_reset"), next = randomUUID();
      const session = await createEmployeeSession(member);
      const database = getDb(), transact = database.transaction.bind(database);
      let second: ReturnType<typeof save> | undefined;
      let waited = false;
      if (rollback) vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(database, "transaction").mockImplementationOnce((work, options) =>
        transact(async tx => {
          const result = await work(tx);
          second = save(token, next);
          await waitForSecondTransaction(tx);
          expect((await links())[0].usedAt).toBeNull();
          expect(await findActiveEmployeeSession(session.token)).not.toBeNull();
          waited = true;
          if (rollback) throw new Error("設定取消し");
          return result;
        }, options));
      const first = await save(token);
      const later = await second;
      expect(waited).toBe(true);
      expect([first.status, later?.status]).toEqual(rollback ? [503, 204] : [204, 410]);
      expect((await links())[0].usedAt).toBeInstanceOf(Date);
      expect(await findActiveEmployeeSession(session.token)).toBeNull();
      expect(await createLoginSession(company, "002", rollback ? next : password)).not.toBeNull();
    }));

  dbTest("再設定の" + outcome + "を待つ旧パスワードでのログインは最新のハッシュに従う", () =>
    withDirectory(async fixture => {
      const { company, member } = fixture;
      const { addLink, links } = prepare(fixture);
      const token = await addLink("password_reset"), old = randomUUID();
      const database = getDb(), transact = database.transaction.bind(database);
      await database.update(employees).set({ passwordHash: await hashPassword(old) }).where(eq(employees.id, member));
      let login: ReturnType<typeof createLoginSession> | undefined;
      let waited = false;
      if (rollback) vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(database, "transaction").mockImplementationOnce((work, options) =>
        transact(async tx => {
          const result = await work(tx);
          login = createLoginSession(company, "002", old);
          await waitForSecondTransaction(tx);
          waited = true;
          if (rollback) throw new Error("設定取消し");
          return result;
        }, options));
      const response = await save(token);
      const session = await login;
      expect(waited).toBe(true);
      expect(response.status).toBe(rollback ? 503 : 204);
      expect(Boolean(session)).toBe(rollback);
      expect(Boolean((await links())[0].usedAt)).toBe(!rollback);
    }));
}

dbTest("先に社員行を確保した旧ログインの登録を待ち、直後の再設定でそのセッションも失効させる", () =>
  withDirectory(async fixture => {
    const { company, member } = fixture;
    const { addLink, links } = prepare(fixture);
    const token = await addLink("password_reset"), old = randomUUID();
    const database = getDb(), transact = database.transaction.bind(database);
    await database.update(employees).set({ passwordHash: await hashPassword(old) }).where(eq(employees.id, member));
    let update: ReturnType<typeof save> | undefined;
    vi.spyOn(database, "transaction").mockImplementationOnce(transact).mockImplementationOnce((work, options) =>
      transact(async tx => {
        const result = await work(tx);
        update = save(token);
        await waitForSecondTransaction(tx);
        expect((await links())[0].usedAt).toBeNull();
        return result;
      }, options));
    const session = await createLoginSession(company, "002", old);
    expect((await update)?.status).toBe(204);
    expect(session).not.toBeNull();
    expect(await findActiveEmployeeSession(session?.token)).toBeNull();
  }));

dbTest("同じ操作IDは再発行できる時期でも再送せず、対象や内容の変更にも使い回せない", () =>
  withDirectory(async fixture => {
    const { send, codes, links } = prepare(fixture);
    const id = randomUUID();
    expect(await requestPasswordReset(codes, id)).toBe("sent");
    expect(await requestPasswordReset(codes, id)).toBe("replayed");
    expect(await requestPasswordReset({ ...codes, employeeId: "001" }, id)).toBe("reused");
    const suppressed = randomUUID();
    expect(await requestPasswordReset(codes, suppressed)).toBe("suppressed");
    const [link] = await links();
    // トークンの履歴に依存せず、直近の発行がなくなった後も操作IDで抑止する。
    await fixture.db.delete(tokens).where(eq(tokens.id, link.id));
    expect(await requestPasswordReset(codes, suppressed)).toBe("replayed");
    expect(await requestPasswordReset(codes, id)).toBe("replayed");
    expect(send).toHaveBeenCalledTimes(1);
    expect(await requestPasswordReset(codes, randomUUID())).toBe("sent");
    expect(send).toHaveBeenCalledTimes(2);
  }));

for (const rollback of [false, true]) {
  const outcome = rollback ? "先行取消し" : "先行確定";
  dbTest("再発行を旧リンクの使用が待ち、" + outcome + "後の使用可否と全セッションを照合する", () =>
    withDirectory(async fixture => {
      const { issue, links, addLink, send } = prepare(fixture);
      const old = await addLink("password_reset");
      const session = await createEmployeeSession(fixture.member);
      const database = getDb(), transact = database.transaction.bind(database);
      let second: ReturnType<typeof save> | undefined;
      vi.spyOn(database, "transaction").mockImplementationOnce(transact).mockImplementationOnce((work, options) =>
        transact(async tx => {
          const result = await work(tx);
          second = save(old);
          await waitForSecondTransaction(tx);
          expect(await links()).toMatchObject([{ usedAt: null, revokedAt: null }]);
          if (rollback) throw new Error("再発行取消し");
          return result;
        }, options));
      if (rollback) await expect(issue()).rejects.toThrow("再発行取消し");
      else expect(await issue()).toBe("sent");
      expect((await second)?.status).toBe(rollback ? 204 : 410);
      const rows = await links();
      expect(rows).toHaveLength(rollback ? 1 : 2);
      expect(rows.find(row => row.tokenHash === hashSessionToken(old))).toMatchObject({
        usedAt: rollback ? expect.any(Date) : null, revokedAt: rollback ? null : expect.any(Date),
      });
      expect(Boolean(await findActiveEmployeeSession(session.token))).toBe(!rollback);
      expect((await save(send.mock.calls[0][1])).status).toBe(rollback ? 410 : 204);
    }));

  dbTest("旧リンクの使用を再発行が待ち、" + outcome + "後の使用日時と再発行結果を照合する", () =>
    withDirectory(async fixture => {
      const { issue, links, addLink, send } = prepare(fixture);
      const old = await addLink("password_reset");
      const session = await createEmployeeSession(fixture.member);
      const database = getDb(), transact = database.transaction.bind(database);
      let second: ReturnType<typeof issue> | undefined;
      let waited = false;
      if (rollback) vi.spyOn(console, "error").mockImplementation(() => {});
      vi.spyOn(database, "transaction").mockImplementationOnce((work, options) =>
        transact(async tx => {
          const result = await work(tx);
          second = issue();
          await waitForSecondTransaction(tx);
          expect(await links()).toMatchObject([{ usedAt: null, revokedAt: null }]);
          expect(await findActiveEmployeeSession(session.token)).not.toBeNull();
          waited = true;
          if (rollback) throw new Error("設定取消し");
          return result;
        }, options));
      const first = await save(old);
      expect(await second).toBe("sent");
      expect(waited).toBe(true);
      expect(first.status).toBe(rollback ? 503 : 204);
      const rows = await links();
      expect(rows).toHaveLength(2);
      expect(rows.find(row => row.tokenHash === hashSessionToken(old))).toMatchObject({
        usedAt: rollback ? null : expect.any(Date), revokedAt: rollback ? expect.any(Date) : null,
      });
      expect(Boolean(await findActiveEmployeeSession(session.token))).toBe(rollback);
      expect((await save(send.mock.calls[0][1])).status).toBe(204);
    }));
}
