import { describe, expect, it } from "vitest";
import { findBreaches, summarize, type Sample, type SampleKind } from "./report.js";

function samples(kind: SampleKind, metric: string, values: number[]): Sample[] {
  return values.map((ms) => ({ kind, metric, ms }));
}

function breachesOf(current: Sample[], baseline: Sample[] = []) {
  return findBreaches(summarize(current), summarize(baseline)).map((breach) => [breach.metric, breach.reason]);
}

describe("summarize", () => {
  it("computes nearest rank percentiles", () => {
    const [stats] = summarize(samples("request", "GET /a", [5, 1, 4, 2, 3, 6, 7, 8, 9, 10]));
    expect(stats).toMatchObject({ count: 10, p50: 5, p95: 10, max: 10 });
  });
});

describe("findBreaches", () => {
  it("flags one slow cold start", () => {
    expect(breachesOf(samples("cold_start", "boot + graph evaluation", [21_000]))).toEqual([
      ["boot + graph evaluation", "boot + graph evaluation 21.0 s > 20.0 s"],
    ]);
  });

  it("needs five samples before a route threshold applies", () => {
    expect(breachesOf(samples("request", "GET /orgs/:id", [3000, 3000, 3000, 3000]))).toEqual([]);
    expect(breachesOf(samples("request", "GET /orgs/:id", [3000, 3000, 3000, 3000, 3000]))).toEqual([
      ["GET /orgs/:id", "page GET p95 3.0 s > 1.5 s"],
    ]);
  });

  it("applies the 500 ms limit to POSTs and server actions but not to API GETs", () => {
    const five = [600, 600, 600, 600, 600];
    expect(
      breachesOf([
        ...samples("request", "POST /admin/clients", five),
        ...samples("action", "action isFeatureEnabled", five),
        ...samples("request", "GET /api/health", [9000, 9000, 9000, 9000, 9000]),
        ...samples("request", "GET /admin/clients", five),
      ]).map(([metric]) => metric),
    ).toEqual(["POST /admin/clients", "action isFeatureEnabled"]);
  });

  it("flags a p50 regression over 50% only with five samples on both sides", () => {
    const baseline = samples("request", "GET /api/health", [100, 100, 100, 100, 100]);
    expect(breachesOf(samples("request", "GET /api/health", [151, 151, 151, 151, 151]), baseline)).toEqual([
      ["GET /api/health", "p50 151 ms is 51% above the 7 day baseline 100 ms"],
    ]);
    expect(breachesOf(samples("request", "GET /api/health", [150, 150, 150, 150, 150]), baseline)).toEqual([]);
    expect(breachesOf(samples("request", "GET /api/health", [400, 400, 400, 400]), baseline)).toEqual([]);
    expect(breachesOf(samples("request", "GET /api/health", [400, 400, 400, 400, 400]), baseline.slice(1))).toEqual([]);
  });
});
