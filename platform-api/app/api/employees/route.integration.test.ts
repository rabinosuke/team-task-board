import { randomUUID } from "node:crypto";
import { eq, inArray, sql } from "drizzle-orm";
import { NextRequest } from "next/server";
import { expect, test, vi } from "vitest";
import { EMPLOYEE_SESSION_COOKIE_NAME } from "@team-task-board/contracts/auth";
import { closeDb, getDb } from "@team-task-board/db-client";
import { openTestSetupDb } from "@team-task-board/db-client/testing";
import { companies, employees, operators } from "@/db/schema/accounts";
import { employeeSessions } from "@/db/schema/sessions";
import { createEmployeeSession } from "@/platform/auth/create-employee-session";
import * as session from "@/platform/auth/find-active-employee-session";
import { employeeRegistrationOperations as operations } from "@/db/schema/employee-registration";
import { adminEvents } from "@/db/schema/admin-events";
import { hashPassword } from "@/lib/auth/password";
import { authenticateEmployee } from "@/platform/auth/authenticate-employee";
import { GET, POST } from "./route";

function request(token: string) {
  return GET(new NextRequest("http://platform/api/employees", {
    headers: { Cookie: EMPLOYEE_SESSION_COOKIE_NAME + "=" + token },
  }));
}

const dbTest = test.skipIf(process.env.RUN_DB_TESTS !== "1");

type Fixture = {
  db: Awaited<ReturnType<typeof openTestSetupDb>>;
  company: string;
  other: string;
  admin: string;
  member: string;
  token: string;
};

async function withDirectory(run: (fixture: Fixture) => Promise<void>) {
  const db = await openTestSetupDb("test_app");
  const operator = randomUUID(), company = randomUUID(), other = randomUUID();
  const admin = randomUUID(), member = randomUUID(), outsider = randomUUID();
  try {
    await db.transaction(async tx => {
      await tx.insert(operators).values({ id: operator, email: operator + "@example.test", passwordHash: "unused" });
      await tx.insert(companies).values([company, other].map(id => ({
        id, companyCode: id, name: "一覧確認", createdByOperatorId: operator,
      })));
      await tx.insert(employees).values([admin, member, outsider].map(id => ({
        id, companyId: id === outsider ? other : company, isCompanyAdmin: id === admin,
        employeeCode: id === admin ? "001" : "002", fullName: "同名", email: id + "@example.test",
        passwordHash: "unused", activatedAt: new Date(),
      })));
    });
    const { token } = await createEmployeeSession(admin);
    await run({ db, company, other, admin, member, token });
  } finally {
    await db.transaction(async tx => {
      await tx.delete(operations).where(inArray(operations.actorEmployeeId, [admin, member]));
      await tx.delete(adminEvents).where(inArray(adminEvents.companyId, [company, other]));
      await tx.delete(employeeSessions).where(inArray(employeeSessions.employeeId, [admin, member]));
      await tx.delete(employees).where(inArray(employees.companyId, [company, other]));
      await tx.delete(companies).where(inArray(companies.id, [company, other]));
      await tx.delete(operators).where(eq(operators.id, operator));
    }).finally(() => Promise.all([db.$client.end(), closeDb()]));
  }
}

dbTest("会社管理者だけが所属にかかわらず自社社員の公開項目を読める", () =>
  withDirectory(async ({ admin, member, token }) => {
    expect((await request("")).status).toBe(401);
    const result = await request(token);
    expect(result.status).toBe(200);
    expect(result.headers.get("Cache-Control")).toBe("no-store");
    expect(await result.json()).toEqual({ viewerEmployeeId: admin, employees: [
      { employeeId: admin, employeeCode: "001", name: "同名" },
      { employeeId: member, employeeCode: "002", name: "同名" },
    ] });
    const denied = await request((await createEmployeeSession(member)).token);
    expect(denied.status).toBe(403);
    expect(await denied.json()).not.toHaveProperty("employees");
  }));

dbTest("本人の照合直後に別接続で追加した社員は、次のリクエストの一覧から表示する", () =>
  withDirectory(async ({ db, company, admin, member, token }) => {
    const added = randomUUID();
    const read = session.findActiveEmployeeSession;
    // 実際のセッション照合後、一覧のSELECTより前に別接続で更新を確定する。
    const lookup = vi.spyOn(session, "findActiveEmployeeSession").mockImplementationOnce(async (...args) => {
      const viewer = await read(...args);
      await db.insert(employees).values({
        id: added, companyId: company, employeeCode: "003", fullName: "追加社員", email: added + "@example.test",
      });
      return viewer;
    });
    try {
      const response = await request(token);
      expect(lookup).toHaveBeenCalledOnce();
      expect(response.status).toBe(200);
      const ids = async (result: Response) => (await result.json()).employees.map((row: { employeeId: string }) => row.employeeId);
      expect(await ids(response)).toEqual([admin, member]);
      const next = await request(token);
      expect(next.status).toBe(200);
      expect(await ids(next)).toEqual([admin, member, added]);
    } finally {
      lookup.mockRestore();
    }
  }));

function registration({ admin, member, token, company, db }: Fixture) {
  const input = { expectedViewerEmployeeId: admin, employeeCode: "0003", name: "同名", email: "employee@example.test" };
  const key = randomUUID();
  const send = (body: unknown = input, options: {
    session?: string; site?: string; id?: string; type?: string;
  } = {}) => POST(new NextRequest("http://platform/api/employees", {
    method: "POST", body: typeof body === "string" ? body : JSON.stringify(body),
    headers: {
      Cookie: EMPLOYEE_SESSION_COOKIE_NAME + "=" + (options.session ?? token),
      "Content-Type": options.type ?? "application/json; charset=UTF-8",
      "Idempotency-Key": options.id ?? key, "Sec-Fetch-Site": options.site ?? "same-origin",
    },
  }));
  const count = async (n: number) => {
    expect(await db.select().from(employees).where(eq(employees.companyId, company))).toHaveLength(n + 2);
    expect(await db.select().from(adminEvents).where(eq(adminEvents.companyId, company))).toHaveLength(n);
    expect(await db.select().from(operations).where(inArray(operations.actorEmployeeId, [admin, member]))).toHaveLength(n);
  };
  return { input, key, send, count };
}

dbTest("未招待の一般社員として自社にだけ登録し、本人・対象と初期状態を履歴に残す", () =>
  withDirectory(async fixture => {
    const { db, company, other, admin, token } = fixture;
    const { input, send, count } = registration(fixture);
    await db.insert(employees).values({
      companyId: other, employeeCode: input.employeeCode, fullName: "他社", email: input.email,
    });
    const result = await send({ ...input, name: " 同名 ", employeeCode: " 0003 " });
    expect(result.status).toBe(204);
    expect(result.headers.get("Cache-Control")).toBe("no-store");
    expect(result.headers.has("Idempotency-Replayed")).toBe(false);
    await count(1);
    const rows = await db.select().from(employees).where(eq(employees.companyId, company));
    const created = rows.find(row => row.employeeCode === "0003");
    expect(created).toMatchObject({ fullName: input.name, email: input.email, isCompanyAdmin: false,
      invitedAt: null, activatedAt: null, passwordHash: null });
    expect(await authenticateEmployee(company, "0003", "unused")).toBeNull();
    const [event] = await db.select().from(adminEvents).where(eq(adminEvents.companyId, company));
    expect(event).toMatchObject({ actorEmployeeId: admin, targetEmployeeId: created?.id, teamId: null,
      actorOperatorId: null, eventType: "employee_registered", beforeValues: null,
      afterValues: { invitationStatus: "uninvited", isCompanyAdmin: false } });
    const directory = await (await request(token)).json();
    expect(directory.employees).toContainEqual({ employeeId: created?.id, employeeCode: "0003", name: "同名" });
    expect(JSON.stringify(directory)).not.toContain(input.email);
  }));

dbTest("セッション・本人・会社管理者・送信元と登録項目を検査し、拒否時は履歴も残さない", () =>
  withDirectory(async fixture => {
    const { member, other } = fixture;
    const { send, input, count } = registration(fixture);
    const session = (await createEmployeeSession(member)).token;
    expect((await send(input, { session: "" })).status).toBe(401);
    expect((await send({ ...input, expectedViewerEmployeeId: member }, { session })).status).toBe(403);
    expect((await send({ ...input, expectedViewerEmployeeId: member })).status).toBe(403);
    for (const site of ["same-site", "cross-site"]) expect((await send(input, { site })).status).toBe(403);
    for (const body of ["{", null, { ...input, companyId: other }, { ...input, isCompanyAdmin: true },
      { ...input, employeeCode: "ID  1" }, { ...input, employeeCode: "ID\u200b1" },
      { ...input, name: "\u2060" }, { ...input, email: "x" }, { ...input, name: " " }, { ...input, employeeCode: 3 }]) {
      const response = await send(body);
      expect(response.status).toBe(400);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
    }
    expect((await send(input, { type: "text/plain" })).status).toBe(400);
    expect((await send(input, { id: "bad" })).status).toBe(400);
    await count(0);
    expect((await send()).status).toBe(204);
    await count(1);
  }));

dbTest("本人照合後にセッションが失効した場合は登録を確定しない", () =>
  withDirectory(async fixture => {
    const { send, count } = registration(fixture);
    const find = session.findActiveEmployeeSession;
    const first = vi.spyOn(session, "findActiveEmployeeSession").mockImplementationOnce(async (...args) => {
      const viewer = await find(...args);
      await fixture.db.delete(employeeSessions).where(eq(employeeSessions.employeeId, fixture.admin));
      return viewer;
    });
    try {
      expect((await send()).status).toBe(401);
      await count(0);
    } finally {
      first.mockRestore();
    }
  }));

dbTest("同一操作の同時送信は1件だけ登録し、別内容での操作ID再利用は競合にする", () =>
  withDirectory(async fixture => {
    const { input, send, key, count } = registration(fixture);
    const results = await Promise.all([send(), send({ ...input, name: " 同名 " }, { id: key.toUpperCase() })]);
    expect(results.map(r => r.status)).toEqual([204, 204]);
    expect(results.filter(r => r.headers.get("Idempotency-Replayed") === "true")).toHaveLength(1);
    for (const change of [{ employeeCode: "004" }, { name: "別" }, { email: "new@example.test" }]) {
      const response = await send({ ...input, ...change });
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ code: "operation_reused" });
    }
    await count(1);
  }));

dbTest("異なる操作で同じ社員IDを同時に登録した場合は自社で1人に限る", () =>
  withDirectory(async fixture => {
    const { input, send, count } = registration(fixture);
    const results = await Promise.all([send(), send({ ...input, name: "別" }, { id: randomUUID() })]);
    expect(results.map(r => r.status).sort()).toEqual([204, 409]);
    expect(await results.find(r => r.status === 409)?.json()).toEqual({ code: "employee_code_taken" });
    await count(1);
  }));

dbTest("管理履歴の外部キー制約で失敗したら社員も操作IDも取り消し、同じ操作で再試行できる", () =>
  withDirectory(async fixture => {
    const { send, count } = registration(fixture);
    const actor = vi.spyOn(adminEvents.actorEmployeeId, "mapToDriverValue").mockReturnValueOnce(randomUUID());
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    try {
      const response = await send();
      expect(actor).toHaveBeenCalledWith(fixture.admin);
      expect(response.status).toBe(503);
      expect(response.headers.get("Cache-Control")).toBe("no-store");
      await count(0);
    } finally {
      actor.mockRestore();
      log.mockRestore();
    }
    expect((await send()).status).toBe(204);
    await count(1);
  }));

dbTest("入口で管理者と照合した後もDBの現在の資格を確認し、権限を失った操作者では保存しない", () =>
  withDirectory(async fixture => {
    const { send, count, input } = registration(fixture);
    const { member, company } = fixture;
    const token = (await createEmployeeSession(member)).token;
    // セッションとDBの社員は実在する一般社員。入口の判定だけを権限変更前の状態にする。
    const old = vi.spyOn(session, "findActiveEmployeeSession").mockResolvedValueOnce({
      employeeId: member, companyId: company, isCompanyAdmin: true,
    });
    try {
      const reply = await send({ ...input, expectedViewerEmployeeId: member }, { session: token });
      expect(reply.status).toBe(403);
      expect(old).toHaveBeenCalledOnce();
      await count(0);
    } finally {
      old.mockRestore();
    }
    expect((await send()).status).toBe(204);
    await count(1);
  }));

// 先行POSTの業務処理と履歴登録が終わった時点で、実トランザクションの確定だけを保留する。
for (const sameOperation of [true, false]) {
  for (const rollback of [false, true]) {
    const label = (sameOperation ? "同一操作の再送" : "別操作で同じ社員ID") + (rollback ? "・先行取消" : "・先行確定");
    dbTest("社員登録のロック待ち " + label, () => withDirectory(async fixture => {
      const { input, send, key, count } = registration(fixture);
      const database = getDb();
      const transact = database.transaction.bind(database);
      const secondId = sameOperation ? key : randomUUID();
      const secondInput = sameOperation ? input : { ...input, name: "後続の登録" };
      let pending: ReturnType<typeof send> | undefined;
      let observed = false;
      const stop = new Error("テストで先行登録を取り消す");
      const log = rollback ? vi.spyOn(console, "error").mockImplementation(() => {}) : null;
      const firstTx = vi.spyOn(database, "transaction").mockImplementationOnce((work, options) =>
        transact(async tx => {
          const saved = await work(tx);
          if (saved !== "created") throw new Error("先行の社員登録が未完了です");
          pending = send(secondInput, { id: secondId });
          await vi.waitFor(async () => {
            const { rows } = await tx.execute<{ waiting: boolean }>(sql`
              select exists (
                select 1 from pg_locks where not granted and locktype = 'transactionid'
                  and pg_backend_pid() = any(pg_blocking_pids(pid))
              ) as waiting
            `);
            expect(rows[0].waiting).toBe(true);
          }, { timeout: 2500, interval: 15 });
          // 別接続には操作記録・社員・履歴のいずれも公開されていない。
          await count(0);
          observed = true;
          if (rollback) throw stop;
          return saved;
        }, options));
      try {
        const first = await send();
        const second = await pending;
        expect(observed).toBe(true);
        expect(first.status).toBe(rollback ? 503 : 204);
        expect(second?.status).toBe(rollback || sameOperation ? 204 : 409);
        expect(second?.headers.get("Idempotency-Replayed")).toBe(!rollback && sameOperation ? "true" : null);
        if (second?.status === 409) expect(await second.json()).toEqual({ code: "employee_code_taken" });
        await count(1);
        const [record] = await fixture.db.select().from(operations).where(eq(operations.actorEmployeeId, fixture.admin));
        expect(record.operationId).toBe(rollback ? secondId : key);
        const [event] = await fixture.db.select().from(adminEvents).where(eq(adminEvents.companyId, fixture.company));
        if (!event.targetEmployeeId) throw new Error("管理履歴に対象社員がありません");
        const [target] = await fixture.db.select().from(employees).where(eq(employees.id, event.targetEmployeeId));
        expect(target).toMatchObject({
          companyId: fixture.company, employeeCode: input.employeeCode, fullName: rollback ? secondInput.name : input.name,
        });
      } finally {
        firstTx.mockRestore();
        log?.mockRestore();
      }
    }));
  }
}

dbTest("濁点の表記が異なる社員IDを同時に登録しても1件。受付済みの操作は同じ登録として照合する", () =>
  withDirectory(async fixture => {
    const { input, send, key, count } = registration(fixture);
    const variants = ["ガ-99", "カ\u3099-99"];
    const keys = [key, randomUUID()];
    const results = await Promise.all(variants.map((employeeCode, i) => send({ ...input, employeeCode }, { id: keys[i] })));
    expect(results.map(r => r.status).sort()).toEqual([204, 409]);
    const saved = results.findIndex(r => r.status === 204);
    const replay = await send({ ...input, employeeCode: variants[1 - saved] }, { id: keys[saved] });
    expect(replay.headers.get("Idempotency-Replayed")).toBe("true");
    const directory = await (await request(fixture.token)).json();
    expect(directory.employees).toContainEqual({ employeeCode: "ガ-99", name: input.name, employeeId: expect.any(String) });
    await count(1);
  }));

dbTest("旧IDを変更せず同一会社のNFC重複を拒否。ログインは完全一致を優先し、曖昧な候補を選ばない", () =>
  withDirectory(async fixture => {
    const { db, company, other, admin } = fixture;
    const { send, input } = registration(fixture);
    const password = randomUUID();
    const passwordHash = await hashPassword(password);
    const add = async (employeeCode: string, companyId = company) => {
      const id = randomUUID();
      await db.insert(employees).values({ id, companyId, employeeCode, fullName: "旧社員",
        email: id + "@example.test", passwordHash, activatedAt: new Date() });
      return id;
    };
    const old = await add("A\u030A-01");
    expect(await authenticateEmployee(company, "Å-01", password)).toBe(old);
    expect((await send({ ...input, employeeCode: "Å-01" })).status).toBe(409);
    expect(await db.select().from(operations).where(eq(operations.actorEmployeeId, admin))).toHaveLength(0);
    const second = await add("Å-01");
    expect(await authenticateEmployee(company, "A\u030A-01", password)).toBe(old);
    expect(await authenticateEmployee(company, "Å-01", password)).toBe(second);
    expect(await authenticateEmployee(company, "\u212B-01", password)).toBeNull();
    await add("カ\u3099-10", other);
    expect((await send({ ...input, employeeCode: "ガ-10" })).status).toBe(204);
  }));
