import { afterEach, expect, test, vi } from "vitest";
import { fetchWithEmployeeSession } from "./server";

afterEach(() => vi.unstubAllGlobals());

test("セッションのCookieだけを転送し、キャッシュとリダイレクトを禁止する", async () => {
  const response = new Response(null, { status: 401 });
  const request = vi.fn().mockResolvedValue(response);
  vi.stubGlobal("fetch", request);

  const result = await fetchWithEmployeeSession("http://task-board-api:3000", "/api/teams", "a;b=c");
  // ログイン画面への遷移や401の扱いは呼び出し側に任せる。
  expect(result).toBe(response);
  expect(request).toHaveBeenCalledWith(new URL("http://task-board-api:3000/api/teams"), {
    method: "GET",
    headers: { Cookie: "task_board_employee_session=a%3Bb%3Dc" },
    cache: "no-store",
    redirect: "error",
    signal: expect.any(AbortSignal),
  });
});

test("接続先なし・不正な接続先ではCookieを送らない", () => {
  const request = vi.fn();
  vi.stubGlobal("fetch", request);
  for (const origin of [undefined, "file:///tmp"]) {
    expect(() => fetchWithEmployeeSession(origin, "/api/teams", "example")).toThrow();
  }
  expect(request).not.toHaveBeenCalled();
});
