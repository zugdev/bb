import { describe, expect, it } from "vitest";
import { normalizeRoute, parseLine } from "./parse.js";

describe("parseLine", () => {
  it.each([
    ["@haven/app:dev:   VITE v8.0.9  ready in 14908 ms", { kind: "boot", ms: 14908 }],
    ["  VITE v8.0.9  ready in 3985 ms", { kind: "boot", ms: 3985 }],
    ["@haven/app:dev: 3:56:30 AM [vite] rsc and ssr graphs evaluated in 40288ms", { kind: "graph", ms: 40288 }],
    [
      "@haven/app:dev: GET /orgs/cd95cc01-d972-4d6d-990b-547020260003 200 in 3402ms",
      { kind: "request", method: "GET", route: "/orgs/:id", status: 200, ms: 3402 },
    ],
    ["@haven/app:dev: POST /admin/clients 200 in 638ms", { kind: "request", method: "POST", route: "/admin/clients", status: 200, ms: 638 }],
    ["POST /api/cron/cash/sync 500 in 1.2s", { kind: "request", method: "POST", route: "/api/cron/cash/sync", status: 500, ms: 1200 }],
    [
      "@haven/app:dev: └ ƒ isFeatureEnabled in 5.6ms @fs/Users/gus/prog/hav/haven/typescript/packages/feature-flags/src/actions.ts",
      { kind: "action", route: "isFeatureEnabled", ms: 5.6 },
    ],
    ["@haven/app:dev: 12:31:53 AM [vite] (client) hmr update /app/globals.css?direct", { kind: "hmr" }],
    ["\u001b[32m@haven/app:dev: \u001b[0mGET /sign-in 200 in 5085ms", { kind: "request", method: "GET", route: "/sign-in", status: 200, ms: 5085 }],
  ])("parses %s", (line, expected) => {
    expect(parseLine(line)).toEqual(expected);
  });

  it.each([
    "@haven/app:dev:   ➜  Local:   http://localhost:3102/",
    "@haven/app:dev: [vite] hot updated: /x/entry.rsc.tsx",
    '{"level":"info","message":"GET /orgs 200 in 5ms"}',
    "@haven/app:dev:     at query (/x/client.js:694:17)",
  ])("ignores %s", (line) => {
    expect(parseLine(line)).toBeNull();
  });
});

describe("normalizeRoute", () => {
  it.each([
    ["/orgs/cd95cc01-d972-4d6d-990b-547020260003/clients/42", "/orgs/:id/clients/:id"],
    ["/admin/clients?page=2", "/admin/clients"],
    ["/files/0123456789abcdef0123", "/files/:id"],
    ["/", "/"],
    ["/v2/reports", "/v2/reports"],
  ])("%s -> %s", (input, expected) => {
    expect(normalizeRoute(input)).toBe(expected);
  });
});
