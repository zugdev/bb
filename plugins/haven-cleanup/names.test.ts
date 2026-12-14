import { describe, expect, it } from "vitest";
import { fnv1a, orphanHashedDbs, treeDbs } from "./names.js";

const main = "/projects/haven";

describe("treeDbs", () => {
  it("matches FNV-1a 32 bit reference vectors", () => {
    expect(fnv1a("")).toBe(0x811c9dc5);
    expect(fnv1a("a")).toBe(0xe40c292c);
    expect(fnv1a("foobar")).toBe(0xbf9cf968);
  });

  it("keeps plain names for the main checkout and .trees", () => {
    expect(treeDbs("/projects/.trees/haven-x", main).work).toBe("haven_br_haven_x");
    expect(treeDbs(main, main)).toEqual({ work: "haven_br_haven", test: "haven_br_haven_test" });
    expect(treeDbs("/projects/.trees/haven-x-check", main).work).toBe("haven_br_haven_x");
  });

  it("hashes the canonical owner path of a bb worktree and its check sibling", () => {
    const tree = "/Users/gus/.bb/plugins/environment-git-worktree/host-data/worktrees/thr_abc-1/haven";
    const hash = fnv1a(tree).toString(16).padStart(8, "0");
    expect(treeDbs(tree, main)).toEqual({ work: `haven_br_haven_${hash}`, test: `haven_br_haven_${hash}_test` });
    expect(treeDbs(`${tree}-check`, main)).toEqual(treeDbs(tree, main));
    expect(treeDbs("/link/thr_abc-1/haven", main, (p) => p.replace("/link", tree.slice(0, -"/thr_abc-1/haven".length)))).toEqual(
      treeDbs(tree, main),
    );
  });

  it("fits NAMEDATALEN and keeps the hash for long names", () => {
    const long = "x".repeat(200);
    const a = treeDbs(`/a/${long}`, main);
    expect(a.test.length).toBeLessThanOrEqual(63);
    expect(a.work).not.toBe(treeDbs(`/b/${long}`, main).work);
  });
});

describe("orphanHashedDbs", () => {
  it("drops only hashed names absent from the keep set", () => {
    const existing = [
      "haven_br_haven",
      "haven_br_haven_fix_admin_tab_fallback",
      "haven_br_agent_a333476ca530405e2",
      "haven_br_haven_0badf00d",
      "haven_br_haven_0badf00d_test",
      "haven_br_haven_12345678",
    ];
    expect(orphanHashedDbs(existing, new Set(["haven_br_haven_12345678"]))).toEqual([
      "haven_br_haven_0badf00d",
      "haven_br_haven_0badf00d_test",
    ]);
  });
});
