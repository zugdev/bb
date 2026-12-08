import { describe, expect, it } from "vitest";
import { rankPaths } from "./quick-open.js";

const PATHS = [
  "src/components/tax-tracker.tsx",
  "src/components/tax-tracker-overview.tsx",
  "src/lib/overview-utils.ts",
  "docs/tracker.md",
];

describe("rankPaths", () => {
  it("ranks filename prefixes above filename and path subsequences", () => {
    expect(rankPaths(PATHS, "overview", 10)).toEqual([
      "src/lib/overview-utils.ts",
      "src/components/tax-tracker-overview.tsx",
    ]);
  });

  it("matches abbreviations across the filename and falls back to the path", () => {
    expect(rankPaths(PATHS, "ttov", 10)).toEqual([
      "src/components/tax-tracker-overview.tsx",
    ]);
    expect(rankPaths(PATHS, "libutil", 10)).toEqual([
      "src/lib/overview-utils.ts",
    ]);
  });

  it("drops paths without the query's characters in order and respects the limit", () => {
    expect(rankPaths(PATHS, "zzz", 10)).toEqual([]);
    expect(rankPaths(PATHS, "", 2)).toHaveLength(2);
  });
});
