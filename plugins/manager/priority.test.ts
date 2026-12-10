import { describe, expect, it } from "vitest";
import { groupByProject, urgencyOf, type Ranked } from "./priority";

function entry(
  item: string,
  projectId: string,
  urgency: Ranked<string>["urgency"],
  waitingSince: number,
): Ranked<string> {
  return { item, projectId, urgency, waitingSince };
}

describe("urgencyOf", () => {
  it("ranks pending prompts, failures, questions and finished work in that order", () => {
    expect(urgencyOf("waiting-for-input", false)).toBe(0);
    expect(urgencyOf("unread-error", true)).toBe(1);
    expect(urgencyOf("queued-failed", false)).toBe(1);
    expect(urgencyOf("unread-success", true)).toBe(2);
    expect(urgencyOf("none", false)).toBe(3);
  });
});

describe("groupByProject", () => {
  it("puts the project with the most urgent thread first and the oldest wait first within a band", () => {
    const groups = groupByProject([
      entry("bb done", "bb", 3, 1),
      entry("haven question new", "haven", 2, 50),
      entry("haven question old", "haven", 2, 10),
      entry("bb prompt", "bb", 0, 99),
      entry("jet done", "jet", 3, 0),
    ]);
    expect(
      groups.map((group) => [
        group.projectId,
        group.entries.map((ranked) => ranked.item),
      ]),
    ).toEqual([
      ["bb", ["bb prompt", "bb done"]],
      ["haven", ["haven question old", "haven question new"]],
      ["jet", ["jet done"]],
    ]);
  });
});
