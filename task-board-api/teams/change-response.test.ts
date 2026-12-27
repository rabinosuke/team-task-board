import { expect, test, vi } from "vitest";
import { changeResponse } from "./change-response";

test("確定後の詳細取得だけに失敗したら更新成功を204で伝える", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  try {
    const fail = async () => { throw new Error("read failed"); };
    expect((await changeResponse("saved", fail))?.status).toBe(204);
    expect((await changeResponse("saved", async () => null))?.status).toBe(204);
    await expect(changeResponse("conflict", fail)).rejects.toThrow("read failed");
    expect(await changeResponse("read", async () => null)).toBeNull();
  } finally {
    log.mockRestore();
  }
});
