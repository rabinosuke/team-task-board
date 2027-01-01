import { afterEach, expect, test, vi } from "vitest";
import { POST as forgot } from "./forgot-password/route";
import { POST as reset } from "./reset-password/route";
import { POST as activate } from "./activate/route";

afterEach(() => vi.unstubAllEnvs());

for (const [name, post] of Object.entries({ forgot, reset, activate })) {
  test(name + " は送信元の未確認・不一致を入力検査の前に拒否する", async () => {
    const origin = "https://board.example.test";
    vi.stubEnv("INVITATION_ORIGIN", origin);
    // 不正な本文を固定し、送信元の検査を通ったときだけ400になることを確認する。
    async function status(site?: string, source?: string) {
      const headers = new Headers({ "Content-Type": "application/json" });
      if (site !== undefined) headers.set("Sec-Fetch-Site", site);
      if (source !== undefined) headers.set("Origin", source);
      const result = await post(new Request("http://platform/", { method: "POST", headers, body: "{}" }));
      expect(result.headers.get("Cache-Control")).toBe("no-store");
      return result.status;
    }
    expect(await status()).toBe(403);
    expect(await status(undefined, "null")).toBe(403);
    expect(await status("same-site", origin)).toBe(403);
    expect(await status("cross-site")).toBe(403);
    expect(await status("same-origin", "https://other.example.test")).toBe(403);
    expect(await status(undefined, origin)).toBe(400);
    expect(await status("same-origin")).toBe(400);
    expect(await status("same-origin", origin)).toBe(400);
    vi.stubEnv("INVITATION_ORIGIN", undefined);
    expect(await status(undefined, origin)).toBe(403);
  });
}
