import { NextRequest } from "next/server";
import { afterEach, expect, test, vi } from "vitest";
import { POST } from "./login/route";
import { GET } from "./session/route";
import { GET as internal } from "../../internal/employee-session/route";
import { authenticateEmployee } from "@/platform/auth/authenticate-employee";
import { findActiveEmployeeSession } from "@/platform/auth/find-active-employee-session";

vi.mock("@/platform/auth/authenticate-employee");
vi.mock("@/platform/auth/find-active-employee-session");

const login = () => POST(new Request("http://platform/api/auth/login", {
  method: "POST", body: JSON.stringify({ companyId: "C", employeeId: "E", password: "test" }),
}));

afterEach(() => { vi.restoreAllMocks(); vi.resetAllMocks(); });

test("認証の依存先が停止したら全入口で503とJSONを返し、内部情報を表示しない", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const error = new Error("private");
  vi.mocked(authenticateEmployee).mockRejectedValue(error);
  vi.mocked(findActiveEmployeeSession).mockRejectedValue(error);
  for (const response of [await login(), await GET(new NextRequest("http://platform/")), await internal(new NextRequest("http://platform/"))]) {
    expect(response.status).toBe(503);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect((await response.json()).message).not.toContain("private");
  }
});

test("認証失敗と依存先の障害を区別する", async () => {
  vi.mocked(authenticateEmployee).mockResolvedValue(null);
  expect((await login()).status).toBe(401);
  vi.mocked(findActiveEmployeeSession).mockResolvedValue(null);
  const result = await GET(new NextRequest("http://platform/"));
  expect(result.status).toBe(401);
  expect(await result.json()).toEqual({ authenticated: false });
});

test("単一行のログイン情報に改行があれば認証処理に渡さない", async () => {
  for (const field of ["companyId", "employeeId", "password"]) {
    for (const newline of ["\r", "\n", "\u2028", "\u2029"]) {
      const body = { companyId: "C", employeeId: "E", password: "test", [field]: "A" + newline + "B" };
      const result = await POST(new Request("http://platform/api/auth/login", { method: "POST", body: JSON.stringify(body) }));
      expect(result.status).toBe(400);
    }
  }
  expect(authenticateEmployee).not.toHaveBeenCalled();
});
