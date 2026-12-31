import { expect, test } from "vitest";
import { isIsoDateTime } from "./is-iso-date-time";

test("実在するUTCの日時をミリ秒まで含む同じ表記で受け取る", () => {
  expect(isIsoDateTime("2024-02-29T23:59:59.007Z")).toBe(true);
  for (const value of [null, 0, "", "invalid", "2025-02-29T00:00:00.000Z", "2024-02-29T23:59:59Z",
    "2024-02-29T23:59:59.007+00:00"]) expect(isIsoDateTime(value)).toBe(false);
});
