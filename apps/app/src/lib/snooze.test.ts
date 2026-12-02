import { describe, expect, it } from "vitest";
import { snoozePresetUntil } from "./snooze";

function fridayNightFrom(iso: string): string {
  const until = snoozePresetUntil("friday-night", new Date(iso).getTime());
  return new Date(until ?? 0).toString();
}

describe("friday-night snooze", () => {
  it("wakes this Friday at 18:00 during the week", () => {
    expect(fridayNightFrom("2026-12-02T10:00:00")).toBe(
      new Date("2026-12-04T18:00:00").toString(),
    );
  });

  it("wakes the same day on Friday before 18:00", () => {
    expect(fridayNightFrom("2026-12-04T17:59:00")).toBe(
      new Date("2026-12-04T18:00:00").toString(),
    );
  });

  it("wakes next Friday once Friday night has started", () => {
    expect(fridayNightFrom("2026-12-04T18:00:00")).toBe(
      new Date("2026-12-11T18:00:00").toString(),
    );
    expect(fridayNightFrom("2026-12-05T10:00:00")).toBe(
      new Date("2026-12-11T18:00:00").toString(),
    );
  });
});
