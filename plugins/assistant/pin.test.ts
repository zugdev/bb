import { describe, expect, it } from "vitest";
import { FINANCE_LOCKED } from "./contract.js";
import { FinanceLock, hashPin } from "./pin.js";

describe("FinanceLock", () => {
  const stored = hashPin("4821");

  it("issues a session for the right PIN that expires after 15 idle minutes", () => {
    let now = 0;
    const lock = new FinanceLock(() => now);
    expect(lock.unlock("1111", stored).token).toBeNull();
    const { token } = lock.unlock("4821", stored);
    expect(token).not.toBeNull();
    now = 14 * 60_000;
    lock.assertUnlocked(token!);
    now = 28 * 60_000;
    lock.assertUnlocked(token!);
    now = 44 * 60_000;
    expect(() => lock.assertUnlocked(token!)).toThrow(FINANCE_LOCKED);
    expect(() => lock.assertUnlocked("forged")).toThrow(FINANCE_LOCKED);
  });

  it("blocks every attempt for 5 minutes after 5 wrong PINs", () => {
    let now = 0;
    const lock = new FinanceLock(() => now);
    for (const pin of ["0000", "0001", "0002", "0003"]) expect(lock.unlock(pin, stored)).toEqual({ token: null, blockedUntil: null });
    expect(lock.unlock("0004", stored).blockedUntil).toBe(5 * 60_000);
    now = 4 * 60_000;
    expect(lock.unlock("4821", stored).token).toBeNull();
    now = 5 * 60_000;
    expect(lock.unlock("4821", stored).token).not.toBeNull();
  });
});
